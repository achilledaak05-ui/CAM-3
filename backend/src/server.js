import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import express from 'express';
import session from 'express-session';
import connectPgSimple from 'connect-pg-simple';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { migrate, pool } from './db.js';
import { hashPassword, verifyPassword } from './passwords.js';

const app = express();
const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || '127.0.0.1';
const isProduction = process.env.NODE_ENV === 'production';
const sessionSecret = process.env.SESSION_SECRET || '';
const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PgSession = connectPgSimple(session);
const sessionCookieName = isProduction ? '__Host-cam.sid' : 'cam.sid';

if (Buffer.byteLength(sessionSecret, 'utf8') < 32) {
  throw new Error('SESSION_SECRET doit contenir au moins 32 caractères (voir backend/.env.example).');
}

app.disable('x-powered-by');
if (isProduction) app.set('trust proxy', 1);
app.use(helmet({ contentSecurityPolicy: false, crossOriginEmbedderPolicy: false }));
app.use(express.json({ limit: '32kb' }));
app.use(session({
  store: new PgSession({ pool, createTableIfMissing: true, tableName: 'user_sessions' }),
  name: sessionCookieName,
  secret: sessionSecret,
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    secure: isProduction,
    sameSite: 'lax',
    path: '/',
    maxAge: 8 * 60 * 60 * 1000
  }
}));

function fail(res, status, message) {
  return res.status(status).json({ message });
}

function requireSameOriginMutation(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (req.get('sec-fetch-site') === 'cross-site') {
    return fail(res, 403, 'Requête inter-origine refusée.');
  }

  const source = req.get('origin') || req.get('referer');
  if (!source) return fail(res, 403, 'Origine de la requête manquante.');
  try {
    const sourceOrigin = new URL(source).origin;
    const expectedOrigin = new URL(`${req.protocol}://${req.get('host')}`).origin;
    if (sourceOrigin !== expectedOrigin) return fail(res, 403, 'Requête inter-origine refusée.');
  } catch {
    return fail(res, 403, 'Origine de la requête invalide.');
  }
  next();
}

app.use('/api', requireSameOriginMutation);

function text(value, maxLength = 200) {
  return typeof value === 'string' ? value.trim().slice(0, maxLength) : '';
}

function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

async function requireAuth(req, res, next) {
  if (!req.session.user) return fail(res, 401, 'Connexion requise.');
  try {
    const result = await pool.query(
      'SELECT id, username, role FROM app_users WHERE id = $1 AND active = true',
      [req.session.user.id]
    );
    if (!result.rowCount) {
      await new Promise((resolve) => req.session.destroy(() => resolve()));
      return fail(res, 401, 'Session expirée ou compte désactivé.');
    }
    req.session.user = {
      id: result.rows[0].id,
      username: result.rows[0].username,
      role: result.rows[0].role
    };

    next();
  } catch (error) {
    next(error);
  }
}

async function requireMember(req, res, next) {
  if (!req.session?.member?.id) {
    return fail(res, 401, 'Connexion membre requise.');
  }

  try {
    const result = await pool.query(
      `SELECT ma.id, ma.username, m.id AS member_id,
              m.first_names, m.last_name
       FROM member_accounts ma
       JOIN members m ON m.id = ma.member_id
       WHERE ma.id = $1
         AND ma.active = true
         AND m.status = 'actif'`,
      [req.session.member.id]
    );

    if (!result.rowCount) {
      await new Promise((resolve) =>
        req.session.destroy(() => resolve())
      );
      return fail(res, 401, 'Compte membre désactivé.');
    }

    const account = result.rows[0];

    req.session.member = {
      id: account.id,
      memberId: account.member_id,
      username: account.username,
      prenom: account.first_names,
      nom: account.last_name
    };

    next();
  } catch (error) {
    next(error);
  }
}


function requireAdmin(req, res, next) {
  return requireAuth(req, res, (error) => {
    if (error) return next(error);
    if (res.headersSent) return;
    if (req.session.user.role !== 'admin_general') return fail(res, 403, 'Accès réservé à l’administrateur.');
    next();
  });
}

function audit(actorId, action, details) {
  return pool.query(
    'INSERT INTO audit_log (actor_id, action, details) VALUES ($1, $2, $3)',
    [actorId || null, action, JSON.stringify(details || {})]
  );
}

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { message: 'Trop de tentatives. Réessayez dans quelques minutes.' }
});
const memberRegistrationLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { message: 'Trop de créations de compte. Réessayez dans quelques minutes.' }
});
const publicWriteLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 300,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { message: 'Trop de demandes depuis cette connexion. Réessayez plus tard.' }
});
app.get('/api/health', async (_req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ status: 'ok', database: 'connected' });
  } catch {
    fail(res, 503, 'Base de données indisponible.');
  }
});

app.post('/api/auth/login', loginLimiter, async (req, res, next) => {
  try {
    const username = text(req.body?.username, 120);
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!username || !password) return fail(res, 400, 'Identifiant et mot de passe requis.');
    const result = await pool.query(
      'SELECT id, username, password_hash, role, active FROM app_users WHERE lower(username) = lower($1)',
      [username]
    );
    const user = result.rows[0];
    if (!user || !user.active || !(await verifyPassword(password, user.password_hash))) {
      return fail(res, 401, 'Identifiant ou mot de passe incorrect.');
    }
    await new Promise((resolve, reject) => req.session.regenerate((error) => error ? reject(error) : resolve()));
    req.session.user = { id: user.id, username: user.username, role: user.role };
    await audit(user.id, 'Connexion', {});
    res.json({ user: req.session.user });
  } catch (error) {
    next(error);
  }
});

app.get('/api/auth/me', (req, res) => {
  res.json({ user: req.session.user || null });
});

app.post('/api/auth/change-password', requireAuth, async (req, res, next) => {
  try {
    const currentPassword = typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
    const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
    const result = await pool.query('SELECT password_hash FROM app_users WHERE id = $1 AND active = true', [req.session.user.id]);
    if (!result.rowCount || !(await verifyPassword(currentPassword, result.rows[0].password_hash))) {
      return fail(res, 400, 'Mot de passe actuel incorrect.');
    }
    if (newPassword.length < 12) return fail(res, 400, 'Le nouveau mot de passe doit contenir au moins 12 caractères.');
    await pool.query('UPDATE app_users SET password_hash = $1 WHERE id = $2', [await hashPassword(newPassword), req.session.user.id]);
    await audit(req.session.user.id, 'Mot de passe modifié', {});
    res.json({ message: 'Mot de passe modifié.' });
  } catch (error) {
    next(error);
  }
});

app.post('/api/auth/logout', requireAuth, async (req, res, next) => {
  try {
    const actorId = req.session.user.id;
    await audit(actorId, 'Déconnexion', {});
    await new Promise((resolve, reject) => req.session.destroy((error) => error ? reject(error) : resolve()));
    res.clearCookie(sessionCookieName, { httpOnly: true, sameSite: 'lax', secure: isProduction, path: '/' });
    res.status(204).end();
  } catch (error) {
    next(error);
  }
});
// INSCRIPTION ET CONNEXION DES MEMBRES
app.post('/api/member/auth/register', memberRegistrationLimiter, async (req, res, next) => {
  try {
    const username = text(req.body?.username, 80);
    const firstNames = text(req.body?.prenom, 150);
    const lastName = text(req.body?.nom, 100);
    const phone = text(req.body?.tel, 40);
    const email = text(req.body?.email, 254);
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!/^[a-zA-Z0-9._-]{3,80}$/.test(username)) {
      return fail(res, 400, 'Identifiant invalide : utilisez 3 à 80 lettres, chiffres, points, tirets ou tirets bas.');
    }
    if (!firstNames || !lastName || phone.replace(/\D/g, '').length < 6) {
      return fail(res, 400, 'Nom, prénoms et téléphone valide sont obligatoires.');
    }
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return fail(res, 400, 'Adresse e-mail invalide.');
    }
    if (password.length < 12) {
      return fail(res, 400, 'Le mot de passe doit contenir au moins 12 caractères.');
    }

    const memberId = randomUUID();
    const accountId = randomUUID();
    const passwordHash = await hashPassword(password);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `INSERT INTO members
         (id, last_name, first_names, phone, email, status)
         VALUES ($1, $2, $3, $4, $5, 'actif')`,
        [memberId, lastName, firstNames, phone, email]
      );
      await client.query(
        `INSERT INTO member_accounts
         (id, member_id, username, password_hash, active)
         VALUES ($1, $2, $3, $4, true)`,
        [accountId, memberId, username, passwordHash]
      );
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }

    await new Promise((resolve, reject) =>
      req.session.regenerate(error => error ? reject(error) : resolve())
    );
    req.session.member = {
      id: accountId,
      memberId,
      username,
      prenom: firstNames,
      nom: lastName
    };
    res.status(201).json({ member: req.session.member });
  } catch (error) {
    if (error.code === '23505') {
      return fail(res, 409, 'Cet identifiant est déjà utilisé.');
    }
    next(error);
  }
});

app.post('/api/member/auth/login', loginLimiter, async (req, res, next) => {
  try {
    const username = text(req.body?.username, 80);
    const password = typeof req.body?.password === 'string'
      ? req.body.password
      : '';

    if (!username || !password) {
      return fail(res, 400, 'Identifiant et mot de passe requis.');
    }

    const result = await pool.query(
      `SELECT ma.id, ma.username, ma.password_hash,
              m.id AS member_id, m.first_names, m.last_name
       FROM member_accounts ma
       JOIN members m ON m.id = ma.member_id
       WHERE lower(ma.username) = lower($1)
         AND ma.active = true
         AND m.status = 'actif'`,
      [username]
    );

    const account = result.rows[0];

    if (!account || !(await verifyPassword(password, account.password_hash))) {
      return fail(res, 401, 'Identifiant ou mot de passe incorrect.');
    }

    await new Promise((resolve, reject) =>
      req.session.regenerate(error => error ? reject(error) : resolve())
    );

    req.session.member = {
      id: account.id,
      memberId: account.member_id,
      username: account.username,
      prenom: account.first_names,
      nom: account.last_name
    };

    await pool.query(
      'UPDATE member_accounts SET last_login = now() WHERE id = $1',
      [account.id]
    );

    res.json({ member: req.session.member });
  } catch (error) {
    next(error);
  }
});

// PROFIL DU MEMBRE CONNECTÉ
app.get('/api/member/auth/me', (req, res, next) => {
  if (!req.session?.member?.id) return res.json({ member: null });
  return requireMember(req, res, () => {
    res.json({ member: req.session.member });
  });
});

// DÉCONNEXION DU MEMBRE
app.post('/api/member/auth/logout', requireMember, async (req, res, next) => {
  try {
    await new Promise((resolve, reject) =>
      req.session.destroy(error => error ? reject(error) : resolve())
    );

    res.clearCookie(sessionCookieName, {
      httpOnly: true,
      sameSite: 'lax',
      secure: isProduction,
      path: '/'
    });

    res.status(204).end();
  } catch (error) {
    next(error);
  }
});

// ---------- PROFIL PERSONNEL DU MEMBRE ----------

app.get('/api/member/profile', requireMember, async (req, res, next) => {
  try {
    const result = await pool.query(
      `SELECT
         id,
         first_names AS prenom,
         last_name AS nom,
         phone AS tel,
         email,
         department AS departement,
         birth_date::text AS naissance
       FROM members
       WHERE id = $1 AND status = 'actif'`,
      [req.session.member.memberId]
    );

    if (!result.rowCount) {
      return fail(res, 404, 'Profil membre introuvable.');
    }

    res.json({ profile: result.rows[0] });
  } catch (error) {
    next(error);
  }
});


app.patch('/api/member/profile', requireMember, async (req, res, next) => {
  try {
    const prenom = text(req.body?.prenom, 120);
    const nom = text(req.body?.nom, 120);
    const tel = text(req.body?.tel, 40);
    const email = text(req.body?.email, 180);
    const departement = text(req.body?.departement, 120);
    const naissance = text(req.body?.naissance, 10);

    if (!prenom || !nom) {
      return fail(res, 400, 'Les prénoms et le nom sont obligatoires.');
    }

    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return fail(res, 400, 'Adresse e-mail invalide.');
    }

    if (naissance && !/^\d{4}-\d{2}-\d{2}$/.test(naissance)) {
      return fail(res, 400, 'Date de naissance invalide.');
    }

    const result = await pool.query(
      `UPDATE members
       SET first_names = $1,
           last_name = $2,
           phone = $3,
           email = $4,
           department = $5,
           birth_date = $6::date
       WHERE id = $7 AND status = 'actif'
       RETURNING
         id,
         first_names AS prenom,
         last_name AS nom,
         phone AS tel,
         email,
         department AS departement,
         birth_date::text AS naissance`,
      [
        prenom,
        nom,
        tel,
        email,
        departement,
        naissance || null,
        req.session.member.memberId
      ]
    );

    if (!result.rowCount) {
      return fail(res, 404, 'Profil membre introuvable.');
    }

    res.json({
      message: 'Profil mis à jour.',
      profile: result.rows[0]
    });

  } catch (error) {
    next(error);
  }
});

app.get('/api/admin/users', requireAdmin, async (_req, res, next) => {
  try {
    const result = await pool.query(
      `SELECT id, username AS identifiant, username AS nom, role,
        CASE WHEN active THEN 'actif' ELSE 'inactif' END AS statut,
        created_at AS "createdAt" FROM app_users ORDER BY username`
    );
    res.json({ users: result.rows });
  } catch (error) {
    next(error);
  }
});

app.post('/api/admin/users', requireAdmin, async (req, res, next) => {
  try {
    const username = text(req.body?.identifiant, 80);
    const role = text(req.body?.role, 40);
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const roles = ['responsable', 'resp_financier', 'auditeur'];
    if (!/^[a-zA-Z0-9._-]{3,80}$/.test(username) || !roles.includes(role) || password.length < 12) {
      return fail(res, 400, 'Identifiant, rôle de responsable autorisé et mot de passe d’au moins 12 caractères requis.');
    }
    const id = randomUUID();
    const passwordHash = await hashPassword(password);
    await pool.query(
      'INSERT INTO app_users (id, username, password_hash, role, active) VALUES ($1, $2, $3, $4, false)',
      [id, username, passwordHash, role]
    );
    await audit(req.session.user.id, 'Création compte', { userId: id, role });
    res.status(201).json({ id, identifiant: username, nom: username, role, statut: 'inactif' });
  } catch (error) {
    if (error.code === '23505') return fail(res, 409, 'Cet identifiant est déjà utilisé.');
    next(error);
  }
});

app.patch('/api/admin/users/:id/activation', requireAdmin, async (req, res, next) => {
  try {
    const active = req.body?.active;
    if (typeof active !== 'boolean') return fail(res, 400, 'Statut d’activation invalide.');
    if (req.params.id === req.session.user.id && !active) return fail(res, 400, 'Vous ne pouvez pas désactiver votre propre compte.');
    const target = await pool.query('SELECT id, role, active FROM app_users WHERE id = $1', [req.params.id]);
    if (!target.rowCount) return fail(res, 404, 'Compte introuvable.');
    if (!active && target.rows[0].role === 'admin_general' && target.rows[0].active) {
      const count = await pool.query(`SELECT count(*)::int AS total FROM app_users WHERE role = 'admin_general' AND active = true`);
      if (count.rows[0].total <= 1) return fail(res, 400, 'Le dernier compte administrateur actif ne peut pas être désactivé.');
    }
    await pool.query('UPDATE app_users SET active = $1 WHERE id = $2', [active, req.params.id]);
    await audit(req.session.user.id, active ? 'Compte activé' : 'Compte désactivé', { userId: req.params.id });
    res.json({ id: req.params.id, statut: active ? 'actif' : 'inactif' });
  } catch (error) {
    next(error);
  }
});

app.get('/api/public/bootstrap', async (_req, res, next) => {
  try {
    const events = await pool.query(
      `SELECT id, title AS titre, event_type AS type,
              event_date::text AS date, event_time AS heure,
              venue AS lieu
       FROM events
       WHERE active = true
       ORDER BY event_date, event_time`
    );

    res.json({ events: events.rows });
  } catch (error) {
    next(error);
  }
});

app.get('/api/admin/members', requireAdmin, async (_req, res, next) => {
  try {
    const result = await pool.query(
      `SELECT id, last_name AS nom, first_names AS prenom, phone AS tel, email,
        address AS adresse, department AS departement, birth_date::text AS naissance,
        notes, status AS statut,
        created_at AS "createdAt" FROM members ORDER BY last_name, first_names`
    );
    res.json({ members: result.rows });
  } catch (error) {
    next(error);
  }
});

app.post('/api/admin/members', requireAdmin, async (req, res, next) => {
  try {
    const member = {
      nom: text(req.body?.nom, 100),
      prenom: text(req.body?.prenom, 150),
      tel: text(req.body?.tel, 40),
      email: text(req.body?.email, 254),
      adresse: text(req.body?.adresse, 250),
      departement: text(req.body?.departement, 100),
      naissance: /^\d{4}-\d{2}-\d{2}$/.test(text(req.body?.naissance, 10)) ? text(req.body.naissance, 10) : null,
      notes: text(req.body?.notes, 2000),
      statut: text(req.body?.statut, 40) || 'Actif'
    };
    if (!member.nom || !member.prenom) return fail(res, 400, 'Nom et prénoms obligatoires.');
    if (!['actif', 'inactif', 'visiteur', 'nouveau converti'].includes(member.statut.toLowerCase())) return fail(res, 400, 'Statut de membre invalide.');
    if (member.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(member.email)) return fail(res, 400, 'Adresse e-mail invalide.');
    const id = randomUUID();
    await pool.query(
      `INSERT INTO members (id, last_name, first_names, phone, email, address, department, birth_date, notes, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [id, member.nom, member.prenom, member.tel, member.email, member.adresse, member.departement, member.naissance, member.notes, member.statut.toLowerCase()]
    );
    await audit(req.session.user.id, 'Création membre', { memberId: id });
    res.status(201).json({ id, ...member });
  } catch (error) {
    next(error);
  }
});

app.patch('/api/admin/members/:id', requireAdmin, async (req, res, next) => {
  try {
    const member = {
      nom: text(req.body?.nom, 100),
      prenom: text(req.body?.prenom, 150),
      tel: text(req.body?.tel, 40),
      email: text(req.body?.email, 254),
      adresse: text(req.body?.adresse, 250),
      departement: text(req.body?.departement, 100),
      naissance: /^\d{4}-\d{2}-\d{2}$/.test(text(req.body?.naissance, 10)) ? text(req.body.naissance, 10) : null,
      notes: text(req.body?.notes, 2000),
      statut: text(req.body?.statut, 40) || 'Actif'
    };
    if (!member.nom || !member.prenom) return fail(res, 400, 'Nom et prénoms obligatoires.');
    if (!['actif', 'inactif', 'visiteur', 'nouveau converti'].includes(member.statut.toLowerCase())) return fail(res, 400, 'Statut de membre invalide.');
    if (member.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(member.email)) return fail(res, 400, 'Adresse e-mail invalide.');
    const result = await pool.query(
      `UPDATE members SET last_name = $1, first_names = $2, phone = $3, email = $4,
        address = $5, department = $6, birth_date = $7, notes = $8, status = $9 WHERE id = $10 RETURNING id`,
      [member.nom, member.prenom, member.tel, member.email, member.adresse, member.departement, member.naissance, member.notes, member.statut.toLowerCase(), req.params.id]
    );
    if (!result.rowCount) return fail(res, 404, 'Membre introuvable.');
    await audit(req.session.user.id, 'Modification membre', { memberId: req.params.id });
    res.json({ id: req.params.id, ...member });
  } catch (error) {
    next(error);
  }
});

app.get('/api/admin/registrations', requireAdmin, async (req, res, next) => {
  try {
    const eventId = text(req.query.eventId, 80);
    const result = await pool.query(
      `SELECT r.id, r.event_id AS "eventId", e.title AS "eventName", r.member_id AS "memberId",
        m.first_names || ' ' || m.last_name AS "memberName", 'Membre' AS category,
        m.phone AS telephone, m.email, m.address AS adresse, r.registered_at AS "registeredAt",
        r.registered_at::date::text AS date, r.present_at AS "presentAt", (r.present_at IS NOT NULL) AS present
       FROM event_registrations r JOIN events e ON e.id = r.event_id
       JOIN members m ON m.id = r.member_id
       WHERE ($1 = '' OR r.event_id = $1)
       ORDER BY e.event_date, m.last_name, m.first_names`,
      [eventId]
    );
    res.json({ registrations: result.rows });
  } catch (error) {
    next(error);
  }
});

app.get('/api/admin/events', requireAdmin, async (_req, res, next) => {
  try {
    const result = await pool.query(
      `SELECT id, title AS titre, event_type AS type, event_date::text AS date,
        event_time AS heure, venue AS lieu, description, active FROM events ORDER BY event_date DESC`
    );
    res.json({ events: result.rows });
  } catch (error) {
    next(error);
  }
});

app.post('/api/admin/events', requireAdmin, async (req, res, next) => {
  try {
    const title = text(req.body?.titre, 160);
    const eventType = text(req.body?.type, 80);
    const eventDate = text(req.body?.date, 10);
    const eventTime = text(req.body?.heure, 20);
    const venue = text(req.body?.lieu, 180);
    const description = text(req.body?.description, 2000);
    if (!title || !validDate(eventDate)) return fail(res, 400, 'Titre et date valide obligatoires.');
    const id = randomUUID();
    await pool.query(
      `INSERT INTO events (id, title, event_type, event_date, event_time, venue, description)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [id, title, eventType, eventDate, eventTime, venue, description]
    );
    await audit(req.session.user.id, 'Création événement', { eventId: id });
    res.status(201).json({ id, titre: title, type: eventType, date: eventDate, heure: eventTime, lieu: venue, description });
  } catch (error) {
    next(error);
  }
});

app.patch('/api/admin/events/:id', requireAdmin, async (req, res, next) => {
  try {
    const title = text(req.body?.titre, 160);
    const eventType = text(req.body?.type, 80);
    const eventDate = text(req.body?.date, 10);
    const eventTime = text(req.body?.heure, 20);
    const venue = text(req.body?.lieu, 180);
    const description = text(req.body?.description, 2000);
    if (!title || !validDate(eventDate)) return fail(res, 400, 'Titre et date valide obligatoires.');
    const result = await pool.query(
      `UPDATE events SET title = $1, event_type = $2, event_date = $3, event_time = $4, venue = $5, description = $6
       WHERE id = $7 RETURNING id`,
      [title, eventType, eventDate, eventTime, venue, description, req.params.id]
    );
    if (!result.rowCount) return fail(res, 404, 'Événement introuvable.');
    await audit(req.session.user.id, 'Modification événement', { eventId: req.params.id });
    res.json({ id: req.params.id, titre: title, type: eventType, date: eventDate, heure: eventTime, lieu: venue, description });
  } catch (error) {
    next(error);
  }
});

app.delete('/api/admin/events/:id', requireAdmin, async (req, res, next) => {
  try {
    const result = await pool.query('DELETE FROM events WHERE id = $1 RETURNING id', [req.params.id]);
    if (!result.rowCount) return fail(res, 404, 'Événement introuvable.');
    await audit(req.session.user.id, 'Suppression événement', { eventId: req.params.id });
    res.status(204).end();
  } catch (error) {
    next(error);
  }
});

app.delete('/api/admin/members/:id', requireAdmin, async (req, res, next) => {
  try {
    const result = await pool.query('DELETE FROM members WHERE id = $1 RETURNING id', [req.params.id]);
    if (!result.rowCount) return fail(res, 404, 'Membre introuvable.');
    await audit(req.session.user.id, 'Suppression membre', { memberId: req.params.id });
    res.status(204).end();
  } catch (error) {
    next(error);
  }
});

app.post('/api/public/membership-requests', publicWriteLimiter, async (req, res, next) => {
  try {
    const lastName = text(req.body?.nom, 100);
    const firstNames = text(req.body?.prenom, 150);
    const phone = text(req.body?.tel, 40);
    const email = text(req.body?.email, 254);
    const address = text(req.body?.adresse, 250);
    if (!lastName || !firstNames || !phone || phone.replace(/\D/g, '').length < 6) {
      return fail(res, 400, 'Nom, prénoms et téléphone valide sont obligatoires.');
    }
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail(res, 400, 'Adresse e-mail invalide.');
    const duplicate = await pool.query(
      `SELECT 1 FROM membership_requests WHERE status = 'en attente'
       AND (regexp_replace(phone, '[^0-9]', '', 'g') = $1 OR ($2 <> '' AND lower(email) = lower($2))) LIMIT 1`,
      [phone.replace(/\D/g, ''), email]
    );
    if (duplicate.rowCount) return fail(res, 409, 'Une demande avec ce téléphone ou cet e-mail est déjà en attente.');
    const id = randomUUID();
    await pool.query(
      `INSERT INTO membership_requests (id, last_name, first_names, phone, email, address)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [id, lastName, firstNames, phone, email, address]
    );
    res.status(201).json({ id, statut: 'en attente' });
  } catch (error) {
    next(error);
  }
});

app.get('/api/admin/membership-requests', requireAdmin, async (_req, res, next) => {
  try {
    const result = await pool.query(
      `SELECT id, last_name AS nom, first_names AS prenom, phone AS tel, email, address AS adresse,
        status AS statut, created_at AS "submittedAt" FROM membership_requests
       ORDER BY created_at DESC`
    );
    res.json({ requests: result.rows });
  } catch (error) {
    next(error);
  }
});

app.patch('/api/admin/membership-requests/:id', requireAdmin, async (req, res, next) => {
  const decision = req.body?.decision;
  if (decision !== 'accept' && decision !== 'reject') return fail(res, 400, 'Décision invalide.');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const found = await client.query(
      'SELECT * FROM membership_requests WHERE id = $1 FOR UPDATE',
      [req.params.id]
    );
    const request = found.rows[0];
    if (!request) {
      await client.query('ROLLBACK');
      return fail(res, 404, 'Demande introuvable.');
    }
    if (request.status !== 'en attente') {
      await client.query('ROLLBACK');
      return fail(res, 409, 'Cette demande a déjà été traitée.');
    }
    let memberId = null;
    if (decision === 'accept') {
      memberId = randomUUID();
      await client.query(
        `INSERT INTO members (id, last_name, first_names, phone, email, address)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [memberId, request.last_name, request.first_names, request.phone, request.email, request.address]
      );
    }
    const status = decision === 'accept' ? 'acceptée' : 'refusée';
    await client.query(
      `UPDATE membership_requests SET status = $1, member_id = $2, reviewed_by = $3, reviewed_at = now()
       WHERE id = $4`,
      [status, memberId, req.session.user.id, request.id]
    );
    await client.query(
      'INSERT INTO audit_log (actor_id, action, details) VALUES ($1, $2, $3)',
      [req.session.user.id, 'Traitement demande membre', JSON.stringify({ requestId: request.id, decision })]
    );
    await client.query('COMMIT');
    res.json({ id: request.id, statut: status, memberId });
  } catch (error) {
    await client.query('ROLLBACK');
    next(error);
  } finally {
    client.release();
  }
});

app.post('/api/member/attendance', requireMember, publicWriteLimiter, async (req, res, next) => {
  try {
    const eventId = text(req.body?.eventId, 80);
    if (!eventId) return fail(res, 400, 'Événement requis.');
    const event = await pool.query('SELECT id FROM events WHERE id = $1 AND active = true', [eventId]);
    if (!event.rowCount) return fail(res, 404, 'Événement introuvable ou fermé.');
    const memberId = req.session.member.memberId;
    const registration = await pool.query(
      `UPDATE event_registrations SET present_at = COALESCE(present_at, now())
       WHERE event_id = $1 AND member_id = $2
       RETURNING id, present_at AS "presentAt"`,
      [eventId, memberId]
    );
    if (registration.rowCount) {
      await audit(null, 'Présence membre déclarée', { eventId, memberId });
      return res.json({
        id: registration.rows[0].id,
        statut: 'présence enregistrée',
        presentAt: registration.rows[0].presentAt
      });
    }

    const id = randomUUID();
    await pool.query(
      `INSERT INTO attendance (id, event_id, member_id, category)
       VALUES ($1, $2, $3, 'Membre')`,
      [id, eventId, memberId]
    );
    await audit(null, 'Présence membre déclarée', { eventId, memberId });
    res.status(201).json({ id, statut: 'présence enregistrée' });
  } catch (error) {
    if (error.code === '23505') return fail(res, 409, 'Cette présence est déjà enregistrée pour cet événement.');
    next(error);
  }
});

app.post('/api/public/attendance', publicWriteLimiter, async (req, res, next) => {
  try {
    const eventId = text(req.body?.eventId, 80);
    const category = req.body?.category;
    const guestLastName = text(req.body?.nom, 100);
    const guestFirstNames = text(req.body?.prenom, 150);
    const phone = text(req.body?.tel, 40);
    const email = text(req.body?.email, 254);
    const address = text(req.body?.adresse, 250);
    if (category === 'Membre') return fail(res, 401, 'Connectez-vous à votre compte membre pour déclarer votre présence.');
    if (!eventId || category !== 'Invité(e)') return fail(res, 400, 'Événement et type de participant requis.');
    if (!guestLastName || !guestFirstNames || phone.replace(/\D/g, '').length < 6) {
      return fail(res, 400, 'Nom, prénoms et téléphone valide sont obligatoires pour un invité.');
    }
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail(res, 400, 'Adresse e-mail invalide.');
    const event = await pool.query('SELECT id FROM events WHERE id = $1 AND active = true', [eventId]);
    if (!event.rowCount) return fail(res, 404, 'Événement introuvable ou fermé.');
    const id = randomUUID();
    await pool.query(
      `INSERT INTO attendance (id, event_id, member_id, category, guest_last_name,
        guest_first_names, phone, email, address)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [id, eventId, null, category,
        guestLastName, guestFirstNames, phone, email, address]
    );
    res.status(201).json({ id, statut: 'présence enregistrée' });
  } catch (error) {
    if (error.code === '23505') return fail(res, 409, 'Cette présence est déjà enregistrée pour cet événement.');
    next(error);
  }
});

app.get('/api/member/registrations', requireMember, async (req, res, next) => {
  try {
    const result = await pool.query(
      `SELECT r.id,
              r.event_id AS "eventId",
              e.title AS "eventName",
              e.event_type AS type,
              e.event_date::text AS date,
              e.event_time AS heure,
              e.venue AS lieu,
              r.registered_at AS "registeredAt",
              r.present_at AS "presentAt"
       FROM event_registrations r
       JOIN events e ON e.id = r.event_id
       WHERE r.member_id = $1
       ORDER BY r.registered_at DESC`,
      [req.session.member.memberId]
    );
    res.json({
      registrations: result.rows.map(registration => ({
        ...registration,
        present: Boolean(registration.presentAt)
      }))
    });
  } catch (error) {
    next(error);
  }
});

app.post('/api/member/registrations', requireMember, publicWriteLimiter, async (req, res, next) => {
  try {
    const eventId = text(req.body?.eventId, 80);
    const memberId = req.session.member.memberId;

    if (!eventId) {
      return fail(res, 400, 'Événement requis.');
    }

    const event = await pool.query(
      'SELECT id FROM events WHERE id = $1 AND active = true',
      [eventId]
    );

    if (!event.rowCount) {
      return fail(res, 404, 'Événement introuvable ou fermé.');
    }

    const id = randomUUID();

    await pool.query(
      `INSERT INTO event_registrations (id, event_id, member_id)
       VALUES ($1, $2, $3)`,
      [id, eventId, memberId]
    );

    res.status(201).json({
      id,
      statut: 'inscription enregistrée'
    });

  } catch (error) {
    if (error.code === '23505') {
      return fail(res, 409, 'Vous êtes déjà inscrit à cet événement.');
    }

    next(error);
  }
});

app.patch('/api/admin/registrations/:id/attendance', requireAdmin, async (req, res, next) => {
  try {
    const present = req.body?.present;
    if (typeof present !== 'boolean') return fail(res, 400, 'La valeur de présence doit être oui ou non.');
    const result = await pool.query(
      `UPDATE event_registrations SET present_at = CASE WHEN $1 THEN COALESCE(present_at, now()) ELSE NULL END
       WHERE id = $2 RETURNING id, present_at AS "presentAt"`,
      [present, req.params.id]
    );
    if (!result.rowCount) return fail(res, 404, 'Inscription introuvable.');
    await audit(req.session.user.id, 'Pointage présence', { registrationId: req.params.id, present });
    res.json({ id: result.rows[0].id, present: Boolean(result.rows[0].presentAt), presentAt: result.rows[0].presentAt });
  } catch (error) {
    next(error);
  }
});

app.get('/api/admin/attendance', requireAdmin, async (req, res, next) => {
  try {
    const eventId = text(req.query.eventId, 80);
    const result = await pool.query(
      `SELECT a.id, a.event_id AS "eventId", e.title AS "eventName", a.member_id AS "memberId",
        CASE WHEN a.category = 'Membre' THEN m.first_names || ' ' || m.last_name
             ELSE a.guest_first_names || ' ' || a.guest_last_name END AS "memberName",
        a.category, a.phone AS telephone, a.email, a.address AS adresse,
        a.checked_in_at AS "presentAt", a.checked_in_at::date::text AS date, true AS present
       FROM attendance a JOIN events e ON e.id = a.event_id
       LEFT JOIN members m ON m.id = a.member_id
       WHERE ($1 = '' OR a.event_id = $1)
         AND (a.member_id IS NULL OR NOT EXISTS (
           SELECT 1 FROM event_registrations r WHERE r.event_id = a.event_id AND r.member_id = a.member_id
         ))
       ORDER BY a.checked_in_at DESC`,
      [eventId]
    );
    res.json({ attendance: result.rows });
  } catch (error) {
    next(error);
  }
});

app.post('/api/contributions', (_req, res) => {
  if (process.env.PAYMENT_PROVIDER_ENABLED !== 'true') {
    return fail(res, 503, 'Le prestataire de paiement n’est pas configuré. Aucune contribution n’a été débitée.');
  }
  return fail(res, 501, 'L’intégration du prestataire de paiement doit être configurée côté serveur.');
});

app.get('/api/contributions/:reference', (_req, res) => {
  fail(res, 404, 'Référence de paiement introuvable. Aucun paiement ne peut être confirmé.');
});

app.get('/', (_req, res) => res.sendFile(path.join(projectRoot, 'index.html')));
app.use('/1-Web-Tableau-de-bord', express.static(path.join(projectRoot, '1-Web-Tableau-de-bord')));
app.use('/2-Application-mobile', express.static(path.join(projectRoot, '2-Application-mobile')));
app.use('/3-E-Offring', express.static(path.join(projectRoot, '3-E-Offring')));

app.use((error, _req, res, _next) => {
  console.error(error);
  if (res.headersSent) return;
  res.status(500).json({ message: 'Erreur interne du serveur.' });
});

await migrate();
app.listen(port, host, () => {
  console.log(`CAM backend disponible sur http://${host}:${port}`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, async () => {
    await pool.end();
    process.exit(0);
  });
}
