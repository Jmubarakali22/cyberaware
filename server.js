const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { URL } = require('url');
const db = require('./db');

const PORT = process.env.PORT || 3040;
const PUBLIC_DIR = path.join(__dirname, 'public');
const SESSION_SECRET = process.env.SESSION_SECRET || 'cyberaware-colombia-dev-secret-2026';

async function saveProviderDocument(provId, docType, fileObj, conn = null) {
  if (!fileObj || !fileObj.file_name || !fileObj.content_base64) return null;
  const safeName = path.basename(String(fileObj.file_name)).replace(/[^a-zA-Z0-9._-]/g, '_');
  const rawBase64 = String(fileObj.content_base64).replace(/^data:[^;]+;base64,/, '');
  const buf = Buffer.from(rawBase64, 'base64');
  const sql = `
    INSERT INTO provider_documents (provider_id, doc_type, file_name, mime_type, file_size, storage_path, file_data)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `;
  const params = [provId, docType, safeName, fileObj.mime_type || 'application/octet-stream', buf.length, safeName, buf];
  if (conn) {
    const [res] = await conn.query(sql, params);
    return Number(res.insertId);
  }
  const res = await db.execute(sql, params);
  return Number(res.insertId);
}

function signSessionToken(user) {
  const payload = Buffer.from(JSON.stringify({
    id: user.id,
    email: user.email,
    role: user.role,
    entity_id: user.entity_id,
    exp: Date.now() + 7 * 86400000
  })).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifySessionToken(token) {
  if (!token || !token.includes('.')) return null;
  const [payload, sig] = token.split('.');
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  if (sig !== expected) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (data.exp < Date.now()) return null;
    return data;
  } catch {
    return null;
  }
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png'
};

function sendJson(res, statusCode, data) {
  res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

function parseBody(req) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    return Promise.resolve(req.body);
  }
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', chunk => {
      raw += chunk;
      if (raw.length > 12 * 1024 * 1024) reject(new Error('Body too large (max 12MB)'));
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Invalid JSON payload'));
      }
    });
    req.on('error', reject);
  });
}

async function getConfigMap() {
  const rows = await db.query('SELECT `key`, value FROM platform_config');
  const map = {};
  for (const r of rows) {
    try {
      map[r.key] = JSON.parse(r.value);
    } catch {
      map[r.key] = r.value;
    }
  }
  return map;
}

async function logAudit(actorName, actorRole, action, entityType, entityId, details, conn = null) {
  const sql = 'INSERT INTO audit_logs (actor_name, actor_role, action, entity_type, entity_id, details) VALUES (?, ?, ?, ?, ?, ?)';
  const params = [actorName || 'System', actorRole || 'system', action, entityType, String(entityId), details];
  if (conn) return conn.query(sql, params);
  return db.execute(sql, params);
}

async function addNotification(targetRole, targetEntityId, titleEn, titleEs, messageEn, messageEs, channel = 'in_app', conn = null) {
  const sql = `
    INSERT INTO notifications (target_role, target_entity_id, title_en, title_es, message_en, message_es, channel)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `;
  const params = [targetRole, targetEntityId, titleEn, titleEs, messageEn, messageEs, channel];
  if (conn) return conn.query(sql, params);
  return db.execute(sql, params);
}

function evaluateClassification(questionnaire, cfg) {
  const employees = Number(questionnaire.employees || 0);
  const rules = cfg.classification_rules || { micro_max_employees: 10, medium_max_employees: 200, require_admin_review_for_enterprise: true };
  let category = 'Micro';
  let needsReview = false;
  if (employees > rules.medium_max_employees) {
    category = 'Enterprise';
    needsReview = Boolean(rules.require_admin_review_for_enterprise);
  } else if (employees > rules.micro_max_employees) {
    category = 'Medium';
  }
  return { category, needsReview };
}

function computeInvoiceFinancials(baseAmount, additionalAmount, urgency, cfg) {
  const urgencyMap = {
    Normal: Number(cfg.urgency_normal_surcharge ?? 0),
    Urgent: Number(cfg.urgency_urgent_surcharge ?? 0.25),
    Critical: Number(cfg.urgency_critical_surcharge ?? 0.50)
  };
  const surchargeRate = urgencyMap[urgency] ?? 0;
  const urgencySurcharge = Math.round(baseAmount * surchargeRate);
  const subtotal = Math.round(baseAmount + additionalAmount + urgencySurcharge);
  const ivaRate = Number(cfg.tax_rate_iva ?? 0.19);
  const taxIva = Math.round(subtotal * ivaRate);
  const totalAmount = subtotal + taxIva;
  const commissionRate = Number(cfg.commission_rate ?? 0.15);
  const platformCommission = Math.round(subtotal * commissionRate);
  const providerNetPayable = subtotal - platformCommission;
  const depositPct = Number(cfg.deposit_percentage ?? 0.30);
  const depositAmount = Math.round(subtotal * depositPct);

  return {
    urgencySurcharge,
    subtotal,
    taxIva,
    totalAmount,
    commissionRate,
    platformCommission,
    providerNetPayable,
    depositAmount
  };
}

async function recalculateInvoiceForTicket(ticketId) {
  const ticket = await db.queryOne('SELECT * FROM tickets WHERE id = ?', [ticketId]);
  if (!ticket) return;
  const inv = await db.queryOne('SELECT * FROM invoices WHERE ticket_id = ?', [ticketId]);
  if (!inv) return;
  const cfg = await getConfigMap();
  const addAmt = ticket.additional_work_status === 'approved' ? Number(ticket.additional_cost) : 0;
  const fin = computeInvoiceFinancials(Number(ticket.agreed_price), addAmt, ticket.urgency, cfg);
  const paidNonDeposit = inv.status === 'paid' ? (Number(inv.total_amount) - Number(inv.deposit_paid)) : 0;
  const balanceDue = Math.max(0, fin.totalAmount - Number(inv.deposit_paid) - paidNonDeposit);
  const newStatus = balanceDue === 0 ? 'paid' : (Number(inv.deposit_paid) > 0 ? 'deposit_paid' : 'deposit_pending');

  await db.execute(
    `UPDATE invoices SET
      base_amount = ?, additional_amount = ?, urgency_surcharge = ?, subtotal = ?, tax_iva = ?,
      total_amount = ?, balance_due = ?, commission_rate = ?, platform_commission = ?,
      provider_net_payable = ?, status = ?
    WHERE id = ?`,
    [
      ticket.agreed_price, addAmt, fin.urgencySurcharge, fin.subtotal, fin.taxIva,
      fin.totalAmount, balanceDue, fin.commissionRate, fin.platformCommission, fin.providerNetPayable,
      newStatus, inv.id
    ]
  );
}

async function handleApi(req, res, urlObj) {
  const pathname = urlObj.pathname;
  const method = req.method;

  // Bootstrap
  if (method === 'GET' && pathname === '/api/bootstrap') {
    const [cfg, territories, categories, users, businesses, providers] = await Promise.all([
      getConfigMap(),
      db.query('SELECT * FROM territories WHERE active = 1 ORDER BY id'),
      db.query('SELECT * FROM service_categories WHERE active = 1 ORDER BY id'),
      db.query('SELECT id, email, full_name, role, entity_id, status FROM users ORDER BY id'),
      db.query('SELECT id, legal_name, category, onboarding_status, membership_status FROM businesses ORDER BY id'),
      db.query('SELECT id, legal_name, onboarding_status, membership_status FROM providers ORDER BY id')
    ]);
    return sendJson(res, 200, { config: cfg, territories, categories, users, businesses, providers });
  }

  // AUTHENTICATION & REGISTRATION
  if (method === 'POST' && pathname === '/api/auth/login') {
    const body = await parseBody(req);
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    if (!email || !password) return sendJson(res, 400, { error: 'Email and password are required' });

    const user = await db.queryOne('SELECT * FROM users WHERE LOWER(email) = ?', [email]);
    if (!user || !db.verifyPassword(password, user.password_hash)) {
      return sendJson(res, 401, { error: 'Invalid email or password' });
    }
    if (user.status !== 'active') return sendJson(res, 403, { error: 'Account is not active' });
    if (body.expected_role && body.expected_role !== 'any') {
      const isAdminRole = user.role === 'admin' || user.role === 'finance';
      if (body.expected_role === 'admin' ? !isAdminRole : user.role !== body.expected_role) {
        return sendJson(res, 403, { error: `This account is registered as "${user.role}", not "${body.expected_role}".` });
      }
    }
    const token = signSessionToken(user);
    await logAudit(user.full_name, user.role, 'USER_LOGIN', 'user', user.id, `Authenticated via ${user.email}`);
    return sendJson(res, 200, {
      token,
      user: { id: user.id, email: user.email, full_name: user.full_name, role: user.role, entity_id: user.entity_id }
    });
  }

  if (method === 'GET' && pathname === '/api/auth/session') {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.replace(/^Bearer\s+/i, '').trim();
    const decoded = verifySessionToken(token);
    if (!decoded) return sendJson(res, 401, { error: 'Invalid or expired session' });
    const user = await db.queryOne('SELECT id, email, full_name, role, entity_id, status FROM users WHERE id = ?', [decoded.id]);
    if (!user || user.status !== 'active') return sendJson(res, 401, { error: 'User not active' });
    return sendJson(res, 200, { user });
  }

  if (method === 'POST' && pathname === '/api/auth/register/customer') {
    const body = await parseBody(req);
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    if (!email || password.length < 6) return sendJson(res, 400, { error: 'Valid email and password (min 6 chars) are required' });
    if (!body.legal_name || !body.nit || !body.primary_contact || !body.address) {
      return sendJson(res, 400, { error: 'Legal name, NIT, primary contact, and address are required' });
    }
    if (await db.queryOne('SELECT id FROM users WHERE LOWER(email) = ?', [email])) {
      return sendJson(res, 409, { error: 'An account with this email already exists' });
    }
    if (await db.queryOne('SELECT id FROM businesses WHERE nit = ?', [body.nit.trim()])) {
      return sendJson(res, 409, { error: 'A business with this NIT is already registered' });
    }

    const cfg = await getConfigMap();
    const questionnaire = {
      employees: Number(body.employees || 10),
      endpoints: Number(body.endpoints || 10),
      handles_pii: Boolean(body.handles_pii),
      cloud_workloads: Boolean(body.cloud_workloads)
    };
    const { category, needsReview } = evaluateClassification(questionnaire, cfg);
    const fees = cfg.membership_fees || { Micro: 480000, Medium: 1450000, Enterprise: 3600000 };
    const fee = fees[category] || 480000;
    const onboardingStatus = needsReview ? 'pending_review' : 'approved';

    const out = await db.withTransaction(async (conn) => {
      const [resBiz] = await conn.query(
        `INSERT INTO businesses (legal_name, nit, primary_contact, email, phone, address, territory_id, category, classification_mode, questionnaire_json, onboarding_status, membership_status, membership_fee)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending_payment', ?)`,
        [
          body.legal_name.trim(), body.nit.trim(), body.primary_contact.trim(), email,
          body.phone || '', body.address.trim(), Number(body.territory_id || 1),
          category, needsReview ? 'manual_review' : 'auto', JSON.stringify(questionnaire), onboardingStatus, fee
        ]
      );
      const bizId = Number(resBiz.insertId);
      await conn.query('INSERT INTO business_locations (business_id, label, address, territory_id, is_primary) VALUES (?, ?, ?, ?, 1)', [
        bizId, body.location_label || 'Sede Principal', body.address.trim(), Number(body.territory_id || 1)
      ]);
      const fullName = `${body.primary_contact.trim()} (${body.legal_name.trim()})`;
      const [resUser] = await conn.query('INSERT INTO users (email, password_hash, full_name, role, entity_id, status) VALUES (?, ?, ?, ?, ?, ?)', [
        email, db.hashPassword(password), fullName, 'customer', bizId, 'active'
      ]);
      const userId = Number(resUser.insertId);
      await logAudit(body.primary_contact, 'customer', 'REGISTER_CUSTOMER', 'business', bizId, `Registered customer ${body.legal_name} -> ${category} (${onboardingStatus}).`, conn);
      await addNotification('admin', null, 'New customer registered', 'Nuevo cliente registrado', `${body.legal_name} registered as ${category}.`, `${body.legal_name} registrado como ${category}.`, 'in_app', conn);
      const user = { id: userId, email, full_name: fullName, role: 'customer', entity_id: bizId };
      return { token: signSessionToken(user), user, category, onboardingStatus, fee };
    });
    return sendJson(res, 201, out);
  }

  if (method === 'POST' && pathname === '/api/auth/register/provider') {
    const body = await parseBody(req);
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    if (!email || password.length < 6) return sendJson(res, 400, { error: 'Valid email and password (min 6 chars) are required' });
    if (!body.legal_name || !body.nit || !body.primary_contact) {
      return sendJson(res, 400, { error: 'Legal name, NIT number, and primary contact are required' });
    }
    const docs = Array.isArray(body.documents) ? body.documents : [];
    const hasLegalReg = docs.some(d => d.doc_type === 'legal_registration' && d.content_base64);
    if (!hasLegalReg) {
      return sendJson(res, 400, { error: 'Legal Registration document upload is required for provider registration' });
    }
    if (await db.queryOne('SELECT id FROM users WHERE LOWER(email) = ?', [email])) {
      return sendJson(res, 409, { error: 'An account with this email already exists' });
    }
    if (await db.queryOne('SELECT id FROM providers WHERE nit = ?', [body.nit.trim()])) {
      return sendJson(res, 409, { error: 'A provider with this NIT is already registered' });
    }

    const cfg = await getConfigMap();
    const fee = (cfg.membership_fees && cfg.membership_fees.Provider) || 1200000;
    const checklist = {
      chamber_commerce: hasLegalReg || Boolean(body.chamber_commerce),
      rut_nit: docs.some(d => d.doc_type === 'nit_rut') || Boolean(body.rut_nit),
      iso_cert: docs.some(d => d.doc_type === 'compliance_cert') || Boolean(body.iso_cert),
      insurance_policy: Boolean(body.insurance_policy),
      technical_interview: false
    };

    const out = await db.withTransaction(async (conn) => {
      const [resProv] = await conn.query(
        `INSERT INTO providers (legal_name, nit, primary_contact, email, phone, summary, onboarding_status, board_notes, checklist_json, membership_status, membership_fee)
         VALUES (?, ?, ?, ?, ?, ?, 'pending_review', '', ?, 'pending_payment', ?)`,
        [
          body.legal_name.trim(), body.nit.trim(), body.primary_contact.trim(), email,
          body.phone || '', body.summary || '', JSON.stringify(checklist), fee
        ]
      );
      const provId = Number(resProv.insertId);
      for (const doc of docs) {
        await saveProviderDocument(provId, doc.doc_type || 'legal_registration', doc, conn);
      }
      if (body.territory_id) {
        await conn.query('INSERT INTO provider_territories (provider_id, territory_id, is_exclusive) VALUES (?, ?, 0)', [provId, Number(body.territory_id)]);
      }
      const fullName = `${body.primary_contact.trim()} (${body.legal_name.trim()})`;
      const [resUser] = await conn.query('INSERT INTO users (email, password_hash, full_name, role, entity_id, status) VALUES (?, ?, ?, ?, ?, ?)', [
        email, db.hashPassword(password), fullName, 'provider', provId, 'active'
      ]);
      const userId = Number(resUser.insertId);
      await logAudit(body.primary_contact, 'provider', 'REGISTER_PROVIDER', 'provider', provId, `Provider ${body.legal_name} (NIT ${body.nit}) registered with ${docs.length} uploaded document(s).`, conn);
      await addNotification('admin', null, 'New provider registered', 'Nuevo proveedor registrado', `${body.legal_name} (NIT ${body.nit}) uploaded legal docs for board review.`, `${body.legal_name} (NIT ${body.nit}) subió documentos legales para revisión.`, 'in_app', conn);
      const user = { id: userId, email, full_name: fullName, role: 'provider', entity_id: provId };
      return { token: signSessionToken(user), user, onboardingStatus: 'pending_review', fee };
    });
    return sendJson(res, 201, out);
  }

  // =========================================================================
  // CUSTOMER PORTAL ENDPOINTS
  // =========================================================================
  if (method === 'GET' && pathname === '/api/customer/overview') {
    const businessId = Number(urlObj.searchParams.get('businessId') || 1);
    const business = await db.queryOne(
      'SELECT b.*, t.name AS territory_name, t.department FROM businesses b JOIN territories t ON b.territory_id = t.id WHERE b.id = ?',
      [businessId]
    );
    if (!business) return sendJson(res, 404, { error: 'Business not found' });

    const [locations, content, banners, catalogue, providers, requests, tickets, invoices, payments, notifications, supportTickets] = await Promise.all([
      db.query('SELECT bl.*, t.name AS territory_name FROM business_locations bl JOIN territories t ON bl.territory_id = t.id WHERE bl.business_id = ? ORDER BY bl.is_primary DESC, bl.id', [businessId]),
      db.query("SELECT * FROM awareness_content WHERE status = 'published' AND (target_category = 'All' OR target_category = ?) ORDER BY id DESC", [business.category]),
      db.query("SELECT * FROM banners WHERE active = 1 AND (target_category = 'All' OR target_category = ?) ORDER BY id DESC", [business.category]),
      db.query('SELECT * FROM service_categories WHERE active = 1 ORDER BY id'),
      db.query(`
        SELECT p.id, p.legal_name, p.summary, p.rating_avg, p.completed_jobs,
          GROUP_CONCAT(DISTINCT t.name) AS territories,
          GROUP_CONCAT(DISTINCT sc.name_en) AS services
        FROM providers p
        LEFT JOIN provider_territories pt ON pt.provider_id = p.id
        LEFT JOIN territories t ON t.id = pt.territory_id
        LEFT JOIN provider_services ps ON ps.provider_id = p.id AND ps.approved = 1
        LEFT JOIN service_categories sc ON sc.id = ps.service_category_id
        WHERE p.onboarding_status = 'approved' AND p.membership_status = 'active'
        GROUP BY p.id, p.legal_name, p.summary, p.rating_avg, p.completed_jobs
        ORDER BY p.rating_avg DESC
      `),
      db.query(`
        SELECT sr.*, bl.label AS location_label, t.name AS territory_name
        FROM service_requests sr
        JOIN business_locations bl ON sr.location_id = bl.id
        JOIN territories t ON sr.territory_id = t.id
        WHERE sr.business_id = ?
        ORDER BY sr.id DESC
      `, [businessId]),
      db.query(`
        SELECT tk.*, sc.name_en AS service_name_en, sc.name_es AS service_name_es,
               p.legal_name AS provider_name, p.email AS provider_email, p.phone AS provider_phone,
               bl.label AS location_label, bl.address AS location_address
        FROM tickets tk
        JOIN service_categories sc ON tk.service_category_id = sc.id
        JOIN providers p ON tk.provider_id = p.id
        JOIN business_locations bl ON tk.location_id = bl.id
        WHERE tk.business_id = ?
        ORDER BY tk.id DESC
      `, [businessId]),
      db.query(`
        SELECT i.*, tk.code AS ticket_code, p.legal_name AS provider_name, sc.name_en AS service_name_en, sc.name_es AS service_name_es
        FROM invoices i
        JOIN tickets tk ON i.ticket_id = tk.id
        JOIN providers p ON i.provider_id = p.id
        JOIN service_categories sc ON tk.service_category_id = sc.id
        WHERE i.business_id = ?
        ORDER BY i.id DESC
      `, [businessId]),
      db.query('SELECT * FROM payments WHERE business_id = ? ORDER BY id DESC', [businessId]),
      db.query("SELECT * FROM notifications WHERE target_role = 'customer' AND (target_entity_id = ? OR target_entity_id IS NULL) ORDER BY id DESC LIMIT 20", [businessId]),
      db.query("SELECT * FROM support_tickets WHERE user_role = 'customer' AND entity_id = ? ORDER BY id DESC", [businessId])
    ]);

    for (const r of requests) {
      r.items = await db.query(
        'SELECT ri.*, sc.code AS service_code, sc.name_en, sc.name_es, sc.base_hourly_rate, sc.fixed_diagnostic_fee FROM request_items ri JOIN service_categories sc ON ri.service_category_id = sc.id WHERE ri.request_id = ?',
        [r.id]
      );
      for (const item of r.items) {
        item.quotations = await db.query(
          "SELECT q.*, p.legal_name AS provider_name, p.rating_avg, p.completed_jobs FROM quotations q JOIN providers p ON q.provider_id = p.id WHERE q.request_item_id = ? AND q.status != 'withdrawn' ORDER BY q.proposed_price ASC",
          [item.id]
        );
      }
    }

    for (const tk of tickets) {
      tk.rating = await db.queryOne('SELECT * FROM ratings WHERE ticket_id = ?', [tk.id]);
      tk.dispute = await db.queryOne('SELECT * FROM cancellations_disputes WHERE ticket_id = ? ORDER BY id DESC LIMIT 1', [tk.id]);
    }

    return sendJson(res, 200, {
      business, locations, content, banners, catalogue, providers, requests, tickets, invoices, payments, notifications, supportTickets
    });
  }

  if (method === 'POST' && pathname === '/api/customer/onboard') {
    const body = await parseBody(req);
    const cfg = await getConfigMap();
    const questionnaire = body.questionnaire || { employees: Number(body.employees || 15), endpoints: Number(body.endpoints || 15), handles_pii: true };
    const { category, needsReview } = evaluateClassification(questionnaire, cfg);
    const fees = cfg.membership_fees || { Micro: 480000, Medium: 1450000, Enterprise: 3600000 };
    const fee = fees[category] || 480000;
    const onboardingStatus = needsReview ? 'pending_review' : 'approved';

    const result = await db.execute(
      `INSERT INTO businesses (legal_name, nit, primary_contact, email, phone, address, territory_id, category, classification_mode, questionnaire_json, onboarding_status, membership_status, membership_fee)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending_payment', ?)`,
      [body.legal_name, body.nit, body.primary_contact, body.email, body.phone, body.address, Number(body.territory_id || 1), category, needsReview ? 'manual_review' : 'auto', JSON.stringify(questionnaire), onboardingStatus, fee]
    );
    const bizId = Number(result.insertId);
    await db.execute('INSERT INTO business_locations (business_id, label, address, territory_id, is_primary) VALUES (?, ?, ?, ?, 1)', [bizId, body.location_label || 'Sede Principal', body.address, Number(body.territory_id || 1)]);
    await db.execute('INSERT INTO users (email, password_hash, full_name, role, entity_id) VALUES (?, ?, ?, ?, ?)', [body.email, db.hashPassword('demo1234'), `${body.primary_contact} (${body.legal_name})`, 'customer', bizId]);
    await logAudit(body.primary_contact, 'customer', 'BUSINESS_ONBOARDED', 'business', bizId, `Classified as ${category} (${onboardingStatus}).`);
    await addNotification('admin', null, 'New business registered', 'Nueva empresa registrada', `${body.legal_name} registered as ${category}.`, `${body.legal_name} registrada como ${category}.`);
    return sendJson(res, 201, { businessId: bizId, category, onboardingStatus, fee });
  }

  if (method === 'POST' && pathname === '/api/customer/profile') {
    const body = await parseBody(req);
    const bizId = Number(body.business_id);
    const biz = await db.queryOne('SELECT * FROM businesses WHERE id = ?', [bizId]);
    if (!biz) return sendJson(res, 404, { error: 'Business not found' });
    await db.execute('UPDATE businesses SET primary_contact = ?, phone = ?, email = ?, address = ? WHERE id = ?', [
      body.primary_contact ?? biz.primary_contact,
      body.phone ?? biz.phone,
      body.email ?? biz.email,
      body.address ?? biz.address,
      bizId
    ]);
    await logAudit(body.primary_contact || biz.primary_contact, 'customer', 'UPDATE_BUSINESS_PROFILE', 'business', bizId, 'Updated contact details and address.');
    return sendJson(res, 200, { updated: true });
  }

  if (method === 'POST' && pathname === '/api/customer/locations') {
    const body = await parseBody(req);
    const r = await db.execute('INSERT INTO business_locations (business_id, label, address, territory_id, is_primary) VALUES (?, ?, ?, ?, 0)', [
      Number(body.business_id), body.label, body.address, Number(body.territory_id)
    ]);
    await logAudit('Customer User', 'customer', 'ADD_LOCATION', 'business', body.business_id, `Added location ${body.label}`);
    return sendJson(res, 201, { id: Number(r.insertId) });
  }

  if (method === 'POST' && pathname === '/api/customer/pay-membership') {
    const body = await parseBody(req);
    const biz = await db.queryOne('SELECT * FROM businesses WHERE id = ?', [Number(body.business_id)]);
    if (!biz) return sendJson(res, 404, { error: 'Business not found' });
    const renewal = new Date(Date.now() + 365 * 86400000).toISOString().slice(0, 10);
    const ref = `${(body.gateway || 'PSE').split(' ')[0].toUpperCase()}-${Math.floor(100000 + Math.random() * 899999)}`;
    await db.execute("UPDATE businesses SET membership_status = 'active', membership_renewal_date = ? WHERE id = ?", [renewal, biz.id]);
    await db.execute("INSERT INTO payments (reference, business_id, payment_type, gateway, amount, status) VALUES (?, ?, 'membership_customer', ?, ?, 'completed')", [ref, biz.id, body.gateway || 'PSE Colombia', biz.membership_fee]);
    await logAudit(biz.primary_contact, 'customer', 'PAY_MEMBERSHIP', 'business', biz.id, `Paid ${biz.membership_fee} COP via ${body.gateway || 'PSE Colombia'} (${ref}).`);
    return sendJson(res, 200, { status: 'active', reference: ref, renewalDate: renewal });
  }

  if (method === 'POST' && pathname === '/api/customer/requests') {
    const body = await parseBody(req);
    const biz = await db.queryOne('SELECT * FROM businesses WHERE id = ?', [Number(body.business_id)]);
    const loc = await db.queryOne('SELECT * FROM business_locations WHERE id = ?', [Number(body.location_id)]);
    if (!biz || !loc) return sendJson(res, 400, { error: 'Invalid business or location' });

    const categoryIds = Array.isArray(body.service_category_ids) ? body.service_category_ids.map(Number) : [];
    if (categoryIds.length === 0) return sendJson(res, 400, { error: 'Select at least one service category' });

    const countRow = await db.queryOne('SELECT COUNT(*) AS c FROM service_requests');
    const code = `REQ-2026-${String(Number(countRow.c) + 1).padStart(3, '0')}`;

    const reqRes = await db.execute(
      "INSERT INTO service_requests (code, business_id, location_id, territory_id, urgency, preferred_timing, title, description, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open')",
      [code, biz.id, loc.id, loc.territory_id, body.urgency || 'Normal', body.preferred_timing || 'Flexible', body.title, body.description]
    );
    const requestId = Number(reqRes.insertId);
    for (const cid of categoryIds) {
      await db.execute("INSERT INTO request_items (request_id, service_category_id, status) VALUES (?, ?, 'awaiting_quotes')", [requestId, cid]);
    }

    const matchedProviders = await db.query(`
      SELECT DISTINCT p.id, p.legal_name
      FROM providers p
      JOIN provider_territories pt ON pt.provider_id = p.id AND pt.territory_id = ?
      JOIN provider_services ps ON ps.provider_id = p.id AND ps.approved = 1
      WHERE p.onboarding_status = 'approved' AND p.membership_status = 'active'
        AND ps.service_category_id IN (${categoryIds.map(() => '?').join(',')})
    `, [loc.territory_id, ...categoryIds]);

    for (const mp of matchedProviders) {
      await addNotification(
        'provider', mp.id,
        `New ${body.urgency || 'Normal'} request: ${code}`,
        `Nueva solicitud ${body.urgency || 'Normal'}: ${code}`,
        `${body.title} in your assigned territory. Customer details hidden until quote acceptance.`,
        `${body.title} en su territorio asignado. Datos del cliente ocultos hasta aceptación.`,
        body.urgency === 'Critical' ? 'push' : 'in_app'
      );
    }
    await logAudit(biz.primary_contact, 'customer', 'CREATE_SERVICE_REQUEST', 'service_request', code, `Created multi-service request (${categoryIds.length} categories). Matched ${matchedProviders.length} providers.`);
    return sendJson(res, 201, { id: requestId, code, matchedProvidersCount: matchedProviders.length });
  }

  const quoteDecideMatch = pathname.match(/^\/api\/customer\/quotations\/(\d+)\/decide$/);
  if (method === 'POST' && quoteDecideMatch) {
    const quoteId = Number(quoteDecideMatch[1]);
    const body = await parseBody(req);
    const quote = await db.queryOne('SELECT * FROM quotations WHERE id = ?', [quoteId]);
    if (!quote) return sendJson(res, 404, { error: 'Quotation not found' });

    if (body.decision === 'decline') {
      await db.execute("UPDATE quotations SET status = 'declined' WHERE id = ?", [quoteId]);
      await logAudit('Customer', 'customer', 'DECLINE_QUOTATION', 'quotation', quoteId, 'Customer declined quotation.');
      return sendJson(res, 200, { status: 'declined' });
    }

    const reqRow = await db.queryOne('SELECT * FROM service_requests WHERE id = ?', [quote.request_id]);
    const itemRow = await db.queryOne('SELECT * FROM request_items WHERE id = ?', [quote.request_item_id]);
    const cfg = await getConfigMap();

    const out = await db.withTransaction(async (conn) => {
      await conn.query("UPDATE quotations SET status = 'accepted' WHERE id = ?", [quoteId]);
      await conn.query("UPDATE quotations SET status = 'declined' WHERE request_item_id = ? AND id != ? AND status = 'submitted'", [quote.request_item_id, quoteId]);
      await conn.query("UPDATE request_items SET status = 'accepted' WHERE id = ?", [quote.request_item_id]);

      const [[remRow]] = await conn.query("SELECT COUNT(*) AS c FROM request_items WHERE request_id = ? AND status != 'accepted' AND status != 'cancelled'", [reqRow.id]);
      await conn.query('UPDATE service_requests SET status = ? WHERE id = ?', [Number(remRow.c) === 0 ? 'in_progress' : 'partially_accepted', reqRow.id]);

      const fin = computeInvoiceFinancials(Number(quote.proposed_price), 0, reqRow.urgency, cfg);
      const [[tkCnt]] = await conn.query('SELECT COUNT(*) AS c FROM tickets');
      const tkCode = `TK-2026-${String(Number(tkCnt.c) + 1).padStart(3, '0')}`;

      const [tkRes] = await conn.query(
        `INSERT INTO tickets (code, request_id, request_item_id, quotation_id, business_id, provider_id, location_id, service_category_id, urgency, agreed_price, urgency_surcharge, deposit_amount, deposit_paid, diagnosis_notes, proposed_tasks_json, additional_work_history_json, execution_notes, completion_notes, deliverables_json, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, '', '[]', '[]', '', '', '[]', 'assigned')`,
        [tkCode, reqRow.id, itemRow.id, quote.id, reqRow.business_id, quote.provider_id, reqRow.location_id, itemRow.service_category_id, reqRow.urgency, quote.proposed_price, fin.urgencySurcharge, fin.depositAmount]
      );
      const ticketId = Number(tkRes.insertId);

      const [[invCnt]] = await conn.query('SELECT COUNT(*) AS c FROM invoices');
      const invNum = `FAC-2026-${String(Number(invCnt.c) + 1).padStart(4, '0')}`;
      await conn.query(
        `INSERT INTO invoices (invoice_number, ticket_id, business_id, provider_id, base_amount, additional_amount, urgency_surcharge, subtotal, tax_iva, total_amount, deposit_paid, balance_due, commission_rate, platform_commission, provider_net_payable, status)
         VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?, 0, ?, ?, ?, ?, 'deposit_pending')`,
        [invNum, ticketId, reqRow.business_id, quote.provider_id, quote.proposed_price, fin.urgencySurcharge, fin.subtotal, fin.taxIva, fin.totalAmount, fin.totalAmount, fin.commissionRate, fin.platformCommission, fin.providerNetPayable]
      );

      await addNotification('provider', quote.provider_id, `Quotation accepted — Ticket ${tkCode} created`, `Cotización aceptada — Ticket ${tkCode} creado`, 'Customer accepted your quote. Full contact & location details are now unlocked.', 'El cliente aceptó su cotización. Datos de contacto y sede desbloqueados.', 'push', conn);
      await logAudit('Customer', 'customer', 'ACCEPT_QUOTATION', 'ticket', tkCode, `Accepted quote #${quoteId}, created ticket ${tkCode} & invoice ${invNum}.`, conn);
      return { ticketId, ticketCode: tkCode, invoiceNumber: invNum };
    });
    return sendJson(res, 201, out);
  }

  const addWorkMatch = pathname.match(/^\/api\/customer\/tickets\/(\d+)\/additional-work$/);
  if (method === 'POST' && addWorkMatch) {
    const ticketId = Number(addWorkMatch[1]);
    const body = await parseBody(req);
    const tk = await db.queryOne('SELECT * FROM tickets WHERE id = ?', [ticketId]);
    if (!tk) return sendJson(res, 404, { error: 'Ticket not found' });

    const approved = body.decision === 'approve';
    const history = JSON.parse(tk.additional_work_history_json || '[]');
    history.push({
      timestamp: new Date().toISOString(),
      actor: 'Customer',
      action: approved ? 'approved' : 'rejected',
      note: body.note || (approved ? 'Additional work approved by customer.' : 'Additional work rejected by customer.')
    });
    const newAddStatus = approved ? 'approved' : 'rejected';
    await db.execute('UPDATE tickets SET additional_work_status = ?, additional_work_history_json = ?, status = ?, updated_at = NOW() WHERE id = ?', [
      newAddStatus, JSON.stringify(history), 'in_execution', ticketId
    ]);
    await recalculateInvoiceForTicket(ticketId);
    await addNotification('provider', tk.provider_id, `Additional work ${newAddStatus} on ${tk.code}`, `Trabajo adicional ${approved ? 'aprobado' : 'rechazado'} en ${tk.code}`, `Customer ${newAddStatus} additional hours (${tk.additional_hours}h).`, `El cliente ${approved ? 'aprobó' : 'rechazó'} las horas adicionales (${tk.additional_hours}h).`);
    await logAudit('Customer', 'customer', approved ? 'APPROVE_ADDITIONAL_WORK' : 'REJECT_ADDITIONAL_WORK', 'ticket', tk.code, `Additional work (${tk.additional_cost} COP) ${newAddStatus}.`);
    return sendJson(res, 200, { additional_work_status: newAddStatus });
  }

  const compDecideMatch = pathname.match(/^\/api\/customer\/tickets\/(\d+)\/completion$/);
  if (method === 'POST' && compDecideMatch) {
    const ticketId = Number(compDecideMatch[1]);
    const body = await parseBody(req);
    const tk = await db.queryOne('SELECT * FROM tickets WHERE id = ?', [ticketId]);
    if (!tk) return sendJson(res, 404, { error: 'Ticket not found' });

    if (body.decision === 'dispute') {
      await db.execute("UPDATE tickets SET status = 'disputed', updated_at = NOW() WHERE id = ?", [ticketId]);
      await db.execute("INSERT INTO cancellations_disputes (ticket_id, request_id, raised_by_role, raised_by_id, type, reason, status, admin_resolution) VALUES (?, ?, 'customer', ?, 'dispute', ?, 'open', '')", [
        ticketId, tk.request_id, tk.business_id, body.reason || 'Deliverables incomplete'
      ]);
      await addNotification('admin', null, `Dispute opened on ${tk.code}`, `Disputa abierta en ${tk.code}`, body.reason || 'Customer raised a completion dispute.', body.reason || 'El cliente abrió una disputa de cierre.');
      await logAudit('Customer', 'customer', 'RAISE_DISPUTE', 'ticket', tk.code, body.reason || 'Dispute raised at completion');
      return sendJson(res, 200, { status: 'disputed' });
    }

    await db.execute("UPDATE tickets SET status = 'completed', updated_at = NOW() WHERE id = ?", [ticketId]);
    await db.execute('UPDATE providers SET completed_jobs = completed_jobs + 1 WHERE id = ?', [tk.provider_id]);
    const inv = await db.queryOne('SELECT * FROM invoices WHERE ticket_id = ?', [ticketId]);
    if (inv && Number(inv.balance_due) > 0 && inv.status !== 'paid') {
      await db.execute("UPDATE invoices SET status = 'balance_due' WHERE id = ?", [inv.id]);
    }
    await addNotification('provider', tk.provider_id, `Completion approved: ${tk.code}`, `Cierre aprobado: ${tk.code}`, 'Customer approved service completion.', 'El cliente aprobó la finalización del servicio.');
    await logAudit('Customer', 'customer', 'APPROVE_COMPLETION', 'ticket', tk.code, 'Customer approved service completion & deliverables.');
    return sendJson(res, 200, { status: 'completed' });
  }

  const payInvMatch = pathname.match(/^\/api\/customer\/invoices\/(\d+)\/pay$/);
  if (method === 'POST' && payInvMatch) {
    const invoiceId = Number(payInvMatch[1]);
    const body = await parseBody(req);
    const inv = await db.queryOne('SELECT * FROM invoices WHERE id = ?', [invoiceId]);
    if (!inv) return sendJson(res, 404, { error: 'Invoice not found' });
    const tk = await db.queryOne('SELECT * FROM tickets WHERE id = ?', [inv.ticket_id]);

    const isDeposit = body.payment_type === 'deposit' && Number(inv.deposit_paid) === 0;
    const payAmount = isDeposit ? Number(tk.deposit_amount) : Number(inv.balance_due);
    if (payAmount <= 0) return sendJson(res, 400, { error: 'No balance due' });

    const ref = `${(body.gateway || 'PSE').split(' ')[0].toUpperCase()}-${Math.floor(1000000 + Math.random() * 8999999)}`;
    const newDepositPaid = isDeposit ? payAmount : Number(inv.deposit_paid);
    const newBalanceDue = Math.max(0, Number(inv.total_amount) - newDepositPaid - (isDeposit ? 0 : payAmount));
    const newInvStatus = newBalanceDue === 0 ? 'paid' : 'deposit_paid';

    await db.execute('UPDATE invoices SET deposit_paid = ?, balance_due = ?, status = ? WHERE id = ?', [newDepositPaid, newBalanceDue, newInvStatus, invoiceId]);
    if (isDeposit) {
      await db.execute("UPDATE tickets SET deposit_paid = ?, status = CASE WHEN status = 'assigned' THEN 'diagnosing' ELSE status END WHERE id = ?", [payAmount, tk.id]);
    }
    await db.execute("INSERT INTO payments (reference, invoice_id, business_id, provider_id, payment_type, gateway, amount, status) VALUES (?, ?, ?, ?, ?, ?, ?, 'completed')", [
      ref, inv.id, inv.business_id, inv.provider_id, isDeposit ? 'deposit' : 'balance', body.gateway || 'PSE Colombia', payAmount
    ]);
    await addNotification('provider', inv.provider_id, `Payment received (${inv.invoice_number})`, `Pago recibido (${inv.invoice_number})`, `Customer paid ${payAmount} COP (${isDeposit ? 'deposit' : 'balance'}).`, `Cliente pagó ${payAmount} COP.`);
    await logAudit('Customer', 'customer', 'PAY_INVOICE', 'invoice', inv.invoice_number, `Paid ${payAmount} COP via ${body.gateway || 'PSE Colombia'} (${ref}).`);
    return sendJson(res, 200, { reference: ref, amount: payAmount, status: newInvStatus });
  }

  const rateMatch = pathname.match(/^\/api\/customer\/tickets\/(\d+)\/rate$/);
  if (method === 'POST' && rateMatch) {
    const ticketId = Number(rateMatch[1]);
    const body = await parseBody(req);
    const tk = await db.queryOne('SELECT * FROM tickets WHERE id = ?', [ticketId]);
    if (!tk) return sendJson(res, 404, { error: 'Ticket not found' });
    const score = Math.min(5, Math.max(1, Number(body.score || 5)));
    await db.execute(
      'INSERT INTO ratings (ticket_id, business_id, provider_id, score, comment) VALUES (?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE score = VALUES(score), comment = VALUES(comment)',
      [ticketId, tk.business_id, tk.provider_id, score, body.comment || '']
    );
    const avgRow = await db.queryOne('SELECT AVG(score) AS a FROM ratings WHERE provider_id = ?', [tk.provider_id]);
    const avgVal = Number(Number(avgRow.a || 5).toFixed(2));
    await db.execute('UPDATE providers SET rating_avg = ? WHERE id = ?', [avgVal, tk.provider_id]);
    await logAudit('Customer', 'customer', 'SUBMIT_RATING', 'ticket', tk.code, `Rated provider ${score}/5 stars.`);
    return sendJson(res, 200, { score, providerAvg: avgVal });
  }

  const cancelReqMatch = pathname.match(/^\/api\/customer\/requests\/(\d+)\/cancel$/);
  if (method === 'POST' && cancelReqMatch) {
    const reqId = Number(cancelReqMatch[1]);
    const body = await parseBody(req);
    const r = await db.queryOne('SELECT * FROM service_requests WHERE id = ?', [reqId]);
    if (!r) return sendJson(res, 404, { error: 'Request not found' });
    await db.execute("UPDATE service_requests SET status = 'cancelled' WHERE id = ?", [reqId]);
    await db.execute("UPDATE request_items SET status = 'cancelled' WHERE request_id = ? AND status != 'accepted'", [reqId]);
    await db.execute("INSERT INTO cancellations_disputes (request_id, raised_by_role, raised_by_id, type, reason, fee_applied, status, admin_resolution) VALUES (?, 'customer', ?, 'cancellation', ?, 0, 'resolved', '')", [
      reqId, r.business_id, body.reason || 'Cancelled before quote acceptance'
    ]);
    await logAudit('Customer', 'customer', 'CANCEL_REQUEST', 'service_request', r.code, body.reason || 'Cancelled before quote acceptance.');
    return sendJson(res, 200, { status: 'cancelled' });
  }

  if (method === 'POST' && pathname === '/api/customer/support') {
    const body = await parseBody(req);
    const cnt = await db.queryOne('SELECT COUNT(*) AS c FROM support_tickets');
    const code = `SUP-2026-${String(Number(cnt.c) + 1).padStart(3, '0')}`;
    await db.execute("INSERT INTO support_tickets (code, user_role, entity_id, reference_code, subject, details, client_confirmed, status) VALUES (?, 'customer', ?, ?, ?, ?, 1, 'open')", [
      code, Number(body.business_id), body.reference_code || '', body.subject, body.details
    ]);
    await addNotification('admin', null, `Support case ${code}`, `Caso soporte ${code}`, body.subject, body.subject);
    await logAudit('Customer', 'customer', 'CREATE_SUPPORT_TICKET', 'support_ticket', code, body.subject);
    return sendJson(res, 201, { code });
  }

  // =========================================================================
  // PROVIDER PORTAL ENDPOINTS
  // =========================================================================
  if (method === 'GET' && pathname === '/api/provider/overview') {
    const providerId = Number(urlObj.searchParams.get('providerId') || 1);
    const provider = await db.queryOne('SELECT * FROM providers WHERE id = ?', [providerId]);
    if (!provider) return sendJson(res, 404, { error: 'Provider not found' });

    const [territories, allCatalogue, selServRows, categoryRequests, matchedItems, myQuotations, tickets, invoices, settlements, ratings, staff, documents, notifications, cfg] = await Promise.all([
      db.query('SELECT t.*, pt.is_exclusive FROM provider_territories pt JOIN territories t ON pt.territory_id = t.id WHERE pt.provider_id = ?', [providerId]),
      db.query('SELECT * FROM service_categories WHERE active = 1 ORDER BY id'),
      db.query('SELECT service_category_id FROM provider_services WHERE provider_id = ?', [providerId]),
      db.query('SELECT * FROM service_category_requests WHERE provider_id = ? ORDER BY id DESC', [providerId]),
      db.query(`
        SELECT ri.id AS request_item_id, ri.status AS item_status,
               sr.id AS request_id, sr.code AS request_code, sr.urgency, sr.preferred_timing, sr.title, sr.description, sr.created_at,
               t.name AS territory_name, b.category AS business_category,
               sc.id AS service_category_id, sc.code AS service_code, sc.name_en, sc.name_es, sc.base_hourly_rate, sc.fixed_diagnostic_fee, sc.estimated_hours
        FROM request_items ri
        JOIN service_requests sr ON ri.request_id = sr.id
        JOIN businesses b ON sr.business_id = b.id
        JOIN territories t ON sr.territory_id = t.id
        JOIN service_categories sc ON ri.service_category_id = sc.id
        JOIN provider_territories pt ON pt.territory_id = sr.territory_id AND pt.provider_id = ?
        JOIN provider_services ps ON ps.service_category_id = ri.service_category_id AND ps.provider_id = ? AND ps.approved = 1
        WHERE sr.status IN ('open', 'partially_accepted') AND ri.status IN ('awaiting_quotes', 'quoted')
        ORDER BY sr.id DESC
      `, [providerId, providerId]),
      db.query(`
        SELECT q.*, sr.code AS request_code, sr.title AS request_title, sr.urgency,
               sc.name_en AS service_name_en, sc.name_es AS service_name_es, t.name AS territory_name
        FROM quotations q
        JOIN service_requests sr ON q.request_id = sr.id
        JOIN request_items ri ON q.request_item_id = ri.id
        JOIN service_categories sc ON ri.service_category_id = sc.id
        JOIN territories t ON sr.territory_id = t.id
        WHERE q.provider_id = ?
        ORDER BY q.id DESC
      `, [providerId]),
      db.query(`
        SELECT tk.*, b.legal_name AS customer_name, b.nit AS customer_nit, b.primary_contact AS customer_contact,
               b.phone AS customer_phone, b.email AS customer_email, b.category AS customer_category,
               bl.label AS location_label, bl.address AS location_address,
               sc.name_en AS service_name_en, sc.name_es AS service_name_es, sc.base_hourly_rate
        FROM tickets tk
        JOIN businesses b ON tk.business_id = b.id
        JOIN business_locations bl ON tk.location_id = bl.id
        JOIN service_categories sc ON tk.service_category_id = sc.id
        WHERE tk.provider_id = ?
        ORDER BY tk.id DESC
      `, [providerId]),
      db.query('SELECT i.*, tk.code AS ticket_code, b.legal_name AS customer_name FROM invoices i JOIN tickets tk ON i.ticket_id = tk.id JOIN businesses b ON i.business_id = b.id WHERE i.provider_id = ? ORDER BY i.id DESC', [providerId]),
      db.query('SELECT * FROM settlements WHERE provider_id = ? ORDER BY id DESC', [providerId]),
      db.query('SELECT r.*, tk.code AS ticket_code, b.legal_name AS customer_name FROM ratings r JOIN tickets tk ON r.ticket_id = tk.id JOIN businesses b ON r.business_id = b.id WHERE r.provider_id = ? ORDER BY r.id DESC', [providerId]),
      db.query("SELECT id, email, full_name, role, entity_id, status FROM users WHERE role IN ('provider', 'provider_staff') AND entity_id = ?", [providerId]),
      db.query('SELECT id, doc_type, file_name, mime_type, file_size, uploaded_at FROM provider_documents WHERE provider_id = ? ORDER BY id DESC', [providerId]),
      db.query("SELECT * FROM notifications WHERE target_role = 'provider' AND (target_entity_id = ? OR target_entity_id IS NULL) ORDER BY id DESC LIMIT 20", [providerId]),
      getConfigMap()
    ]);

    for (const m of matchedItems) {
      m.my_quotation = await db.queryOne('SELECT * FROM quotations WHERE request_item_id = ? AND provider_id = ?', [m.request_item_id, providerId]);
    }

    return sendJson(res, 200, {
      provider,
      territories,
      allCatalogue,
      selectedServiceIds: selServRows.map(r => r.service_category_id),
      categoryRequests,
      matchedItems,
      myQuotations,
      tickets,
      invoices,
      settlements,
      ratings,
      staff,
      documents,
      notifications,
      pricingConfig: {
        commission_rate: cfg.commission_rate,
        urgency_normal_surcharge: cfg.urgency_normal_surcharge,
        urgency_urgent_surcharge: cfg.urgency_urgent_surcharge,
        urgency_critical_surcharge: cfg.urgency_critical_surcharge
      }
    });
  }

  if (method === 'POST' && pathname === '/api/provider/profile') {
    const body = await parseBody(req);
    const provId = Number(body.provider_id);
    const prov = await db.queryOne('SELECT * FROM providers WHERE id = ?', [provId]);
    if (!prov) return sendJson(res, 404, { error: 'Provider not found' });
    await db.execute('UPDATE providers SET primary_contact = ?, phone = ?, email = ?, summary = ? WHERE id = ?', [
      body.primary_contact ?? prov.primary_contact, body.phone ?? prov.phone, body.email ?? prov.email, body.summary ?? prov.summary, provId
    ]);
    await logAudit(body.primary_contact || prov.primary_contact, 'provider', 'UPDATE_PROVIDER_PROFILE', 'provider', provId, 'Updated provider profile details.');
    return sendJson(res, 200, { updated: true });
  }

  if (method === 'POST' && pathname === '/api/provider/pay-membership') {
    const body = await parseBody(req);
    const prov = await db.queryOne('SELECT * FROM providers WHERE id = ?', [Number(body.provider_id)]);
    if (!prov) return sendJson(res, 404, { error: 'Provider not found' });
    const renewal = new Date(Date.now() + 365 * 86400000).toISOString().slice(0, 10);
    const ref = `PSE-${Math.floor(1000000 + Math.random() * 8999999)}`;
    await db.execute("UPDATE providers SET membership_status = 'active', membership_renewal_date = ? WHERE id = ?", [renewal, prov.id]);
    await db.execute("INSERT INTO payments (reference, provider_id, payment_type, gateway, amount, status) VALUES (?, ?, 'membership_provider', ?, ?, 'completed')", [ref, prov.id, body.gateway || 'PSE Colombia', prov.membership_fee]);
    await logAudit(prov.primary_contact, 'provider', 'PAY_PROVIDER_MEMBERSHIP', 'provider', prov.id, `Provider paid annual membership ${prov.membership_fee} COP.`);
    return sendJson(res, 200, { reference: ref, status: 'active' });
  }

  if (method === 'POST' && pathname === '/api/provider/services') {
    const body = await parseBody(req);
    const provId = Number(body.provider_id);
    if (body.requested_name) {
      await db.execute('INSERT INTO service_category_requests (provider_id, requested_name, justification) VALUES (?, ?, ?)', [provId, body.requested_name, body.justification || '']);
      await addNotification('admin', null, 'New service category requested', 'Solicitud de nueva categoría', `Provider #${provId} requested: ${body.requested_name}`, `Proveedor #${provId} solicitó: ${body.requested_name}`);
      await logAudit('Provider', 'provider', 'REQUEST_SERVICE_CATEGORY', 'provider', provId, `Requested new category: ${body.requested_name}`);
      return sendJson(res, 201, { requested: true });
    }
    const ids = Array.isArray(body.service_category_ids) ? body.service_category_ids.map(Number) : [];
    await db.execute('DELETE FROM provider_services WHERE provider_id = ?', [provId]);
    for (const sid of ids) {
      await db.execute('INSERT INTO provider_services (provider_id, service_category_id, approved) VALUES (?, ?, 1)', [provId, sid]);
    }
    await logAudit('Provider', 'provider', 'UPDATE_SERVICES', 'provider', provId, `Updated selected services (${ids.length} categories).`);
    return sendJson(res, 200, { count: ids.length });
  }

  if (method === 'POST' && pathname === '/api/provider/quotations') {
    const body = await parseBody(req);
    const existing = await db.queryOne("SELECT * FROM quotations WHERE request_item_id = ? AND provider_id = ? AND status = 'submitted'", [Number(body.request_item_id), Number(body.provider_id)]);
    if (body.action === 'withdraw' && existing) {
      await db.execute("UPDATE quotations SET status = 'withdrawn' WHERE id = ?", [existing.id]);
      await logAudit('Provider', 'provider', 'WITHDRAW_QUOTATION', 'quotation', existing.id, 'Provider withdrew quotation.');
      return sendJson(res, 200, { status: 'withdrawn' });
    }
    if (existing) {
      await db.execute('UPDATE quotations SET proposed_price = ?, estimated_hours = ?, availability_note = ?, notes = ? WHERE id = ?', [
        Number(body.proposed_price), Number(body.estimated_hours), body.availability_note, body.notes || '', existing.id
      ]);
      await logAudit('Provider', 'provider', 'UPDATE_QUOTATION', 'quotation', existing.id, `Updated quote to ${body.proposed_price} COP.`);
      return sendJson(res, 200, { id: existing.id, updated: true });
    }
    const item = await db.queryOne('SELECT * FROM request_items WHERE id = ?', [Number(body.request_item_id)]);
    const reqRow = await db.queryOne('SELECT * FROM service_requests WHERE id = ?', [item.request_id]);
    const resQ = await db.execute(
      "INSERT INTO quotations (request_id, request_item_id, provider_id, proposed_price, estimated_hours, availability_note, notes, status) VALUES (?, ?, ?, ?, ?, ?, ?, 'submitted')",
      [reqRow.id, item.id, Number(body.provider_id), Number(body.proposed_price), Number(body.estimated_hours), body.availability_note, body.notes || '']
    );
    await db.execute("UPDATE request_items SET status = 'quoted' WHERE id = ? AND status = 'awaiting_quotes'", [item.id]);
    await addNotification('customer', reqRow.business_id, `New quote for ${reqRow.code}`, `Nueva cotización para ${reqRow.code}`, `A provider submitted a quote of ${body.proposed_price} COP.`, `Un proveedor envió cotización por ${body.proposed_price} COP.`);
    await logAudit('Provider', 'provider', 'SUBMIT_QUOTATION', 'quotation', resQ.insertId, `Submitted quote of ${body.proposed_price} COP for ${reqRow.code}.`);
    return sendJson(res, 201, { id: Number(resQ.insertId) });
  }

  const diagMatch = pathname.match(/^\/api\/provider\/tickets\/(\d+)\/diagnosis$/);
  if (method === 'POST' && diagMatch) {
    const ticketId = Number(diagMatch[1]);
    const body = await parseBody(req);
    const tk = await db.queryOne('SELECT * FROM tickets WHERE id = ?', [ticketId]);
    if (!tk) return sendJson(res, 404, { error: 'Ticket not found' });
    if (tk.status === 'completed') return sendJson(res, 400, { error: 'Ticket is already completed' });

    const addHours = Number(body.additional_hours || 0);
    const addCost = Number(body.additional_cost || 0);
    const tasks = Array.isArray(body.proposed_tasks) ? body.proposed_tasks : (addHours > 0 ? [{ task: body.task_description || 'Additional remediation scope', hours: addHours, cost: addCost }] : []);
    const history = JSON.parse(tk.additional_work_history_json || '[]');
    const hasAdditional = addHours > 0 && addCost > 0;
    if (hasAdditional) {
      history.push({ timestamp: new Date().toISOString(), actor: 'Provider', action: 'proposed', note: `${addHours}h adicionales (${addCost} COP): ${body.task_description || 'Scope update'}` });
    }
    const nextStatus = hasAdditional ? 'awaiting_work_approval' : (tk.status === 'pending_completion_approval' ? 'pending_completion_approval' : 'in_execution');
    const nextAddStatus = hasAdditional ? 'pending_approval' : tk.additional_work_status;

    await db.execute(
      `UPDATE tickets SET diagnosis_notes = ?, proposed_tasks_json = ?, additional_hours = ?, additional_cost = ?, additional_work_status = ?, additional_work_history_json = ?, status = ?, updated_at = NOW() WHERE id = ?`,
      [body.diagnosis_notes || tk.diagnosis_notes, JSON.stringify(tasks), addHours, addCost, nextAddStatus, JSON.stringify(history), nextStatus, ticketId]
    );
    if (hasAdditional) {
      await addNotification('customer', tk.business_id, `Additional work approval needed (${tk.code})`, `Aprobación adicional requerida (${tk.code})`, `Provider proposed +${addHours}h (${addCost} COP).`, `El proveedor propuso +${addHours}h (${addCost} COP).`, 'push');
    }
    await logAudit('Provider', 'provider', 'UPDATE_DIAGNOSIS', 'ticket', tk.code, hasAdditional ? `Proposed +${addHours}h (${addCost} COP).` : 'Recorded diagnosis; moved to execution.');
    return sendJson(res, 200, { status: nextStatus });
  }

  const execMatch = pathname.match(/^\/api\/provider\/tickets\/(\d+)\/execution$/);
  if (method === 'POST' && execMatch) {
    const ticketId = Number(execMatch[1]);
    const body = await parseBody(req);
    const tk = await db.queryOne('SELECT * FROM tickets WHERE id = ?', [ticketId]);
    if (!tk) return sendJson(res, 404, { error: 'Ticket not found' });
    if (tk.status === 'completed') return sendJson(res, 400, { error: 'Ticket is already completed' });
    const nextStatus = ['pending_completion_approval', 'awaiting_work_approval'].includes(tk.status) ? tk.status : 'in_execution';
    await db.execute('UPDATE tickets SET actual_hours = ?, execution_notes = ?, status = ?, updated_at = NOW() WHERE id = ?', [
      Number(body.actual_hours || tk.actual_hours), body.execution_notes || tk.execution_notes, nextStatus, ticketId
    ]);
    await logAudit('Provider', 'provider', 'UPDATE_EXECUTION', 'ticket', tk.code, `Logged ${body.actual_hours} actual hours.`);
    return sendJson(res, 200, { status: nextStatus });
  }

  const completeMatch = pathname.match(/^\/api\/provider\/tickets\/(\d+)\/complete$/);
  if (method === 'POST' && completeMatch) {
    const ticketId = Number(completeMatch[1]);
    const body = await parseBody(req);
    const tk = await db.queryOne('SELECT * FROM tickets WHERE id = ?', [ticketId]);
    if (!tk) return sendJson(res, 404, { error: 'Ticket not found' });
    const deliverables = Array.isArray(body.deliverables) ? body.deliverables : String(body.deliverables || 'Informe_Final.pdf').split(',').map(s => s.trim()).filter(Boolean);
    await db.execute("UPDATE tickets SET actual_hours = ?, completion_notes = ?, deliverables_json = ?, status = 'pending_completion_approval', updated_at = NOW() WHERE id = ?", [
      Number(body.actual_hours || tk.actual_hours || 4), body.completion_notes, JSON.stringify(deliverables), ticketId
    ]);
    await addNotification('customer', tk.business_id, `Service ready for approval (${tk.code})`, `Servicio listo para aprobación (${tk.code})`, 'Provider submitted deliverables and completion report.', 'El proveedor entregó evidencias e informe de cierre.', 'push');
    await logAudit('Provider', 'provider', 'SUBMIT_COMPLETION', 'ticket', tk.code, `Submitted completion report & ${deliverables.length} deliverables.`);
    return sendJson(res, 200, { status: 'pending_completion_approval' });
  }

  // =========================================================================
  // ADMIN PORTAL ENDPOINTS
  // =========================================================================
  if (method === 'GET' && pathname === '/api/admin/overview') {
    const [cfg, businesses, providers, territories, serviceCategories, categoryRequests, requests, tickets, invoices, payments, settlements, disputes, content, banners, ratings, supportTickets, users, auditLogs] = await Promise.all([
      getConfigMap(),
      db.query('SELECT b.*, t.name AS territory_name FROM businesses b JOIN territories t ON b.territory_id = t.id ORDER BY b.id DESC'),
      db.query('SELECT * FROM providers ORDER BY id DESC'),
      db.query('SELECT t.*, (SELECT COUNT(*) FROM provider_territories pt WHERE pt.territory_id = t.id) AS provider_count FROM territories t ORDER BY t.id'),
      db.query('SELECT * FROM service_categories ORDER BY id'),
      db.query('SELECT scr.*, p.legal_name AS provider_name FROM service_category_requests scr JOIN providers p ON scr.provider_id = p.id ORDER BY scr.id DESC'),
      db.query("SELECT sr.*, b.legal_name AS business_name, b.category AS business_category, t.name AS territory_name, (SELECT COUNT(*) FROM quotations q WHERE q.request_id = sr.id AND q.status = 'submitted') AS quote_count FROM service_requests sr JOIN businesses b ON sr.business_id = b.id JOIN territories t ON sr.territory_id = t.id ORDER BY sr.id DESC"),
      db.query('SELECT tk.*, b.legal_name AS business_name, p.legal_name AS provider_name, sc.name_en AS service_name_en FROM tickets tk JOIN businesses b ON tk.business_id = b.id JOIN providers p ON tk.provider_id = p.id JOIN service_categories sc ON tk.service_category_id = sc.id ORDER BY tk.id DESC'),
      db.query('SELECT i.*, tk.code AS ticket_code, b.legal_name AS business_name, p.legal_name AS provider_name FROM invoices i JOIN tickets tk ON i.ticket_id = tk.id JOIN businesses b ON i.business_id = b.id JOIN providers p ON i.provider_id = p.id ORDER BY i.id DESC'),
      db.query('SELECT * FROM payments ORDER BY id DESC'),
      db.query('SELECT s.*, p.legal_name AS provider_name FROM settlements s JOIN providers p ON s.provider_id = p.id ORDER BY s.id DESC'),
      db.query('SELECT * FROM cancellations_disputes ORDER BY id DESC'),
      db.query('SELECT * FROM awareness_content ORDER BY id DESC'),
      db.query('SELECT * FROM banners ORDER BY id DESC'),
      db.query('SELECT r.*, tk.code AS ticket_code, b.legal_name AS business_name, p.legal_name AS provider_name FROM ratings r JOIN tickets tk ON r.ticket_id = tk.id JOIN businesses b ON r.business_id = b.id JOIN providers p ON r.provider_id = p.id ORDER BY r.id DESC'),
      db.query('SELECT * FROM support_tickets ORDER BY id DESC'),
      db.query('SELECT id, email, full_name, role, entity_id, status FROM users ORDER BY id'),
      db.query('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 60')
    ]);

    for (const p of providers) {
      p.territories = await db.query('SELECT t.id, t.name, pt.is_exclusive FROM provider_territories pt JOIN territories t ON pt.territory_id = t.id WHERE pt.provider_id = ?', [p.id]);
      p.services = await db.query('SELECT sc.id, sc.name_en FROM provider_services ps JOIN service_categories sc ON ps.service_category_id = sc.id WHERE ps.provider_id = ?', [p.id]);
      p.documents = await db.query('SELECT id, doc_type, file_name, mime_type, file_size, uploaded_at FROM provider_documents WHERE provider_id = ? ORDER BY id DESC', [p.id]);
    }

    const kpis = {
      totalBusinesses: businesses.length,
      pendingBusinesses: businesses.filter(b => b.onboarding_status === 'pending_review').length,
      totalProviders: providers.length,
      pendingProviders: providers.filter(p => p.onboarding_status !== 'approved').length,
      openRequests: requests.filter(r => r.status === 'open' || r.status === 'partially_accepted').length,
      activeTickets: tickets.filter(t => t.status !== 'completed' && t.status !== 'cancelled').length,
      grossRevenue: invoices.reduce((s, i) => s + Number(i.total_amount), 0),
      totalCommissions: invoices.reduce((s, i) => s + Number(i.platform_commission), 0),
      openDisputes: disputes.filter(d => d.status === 'open').length
    };

    return sendJson(res, 200, {
      config: cfg, kpis, businesses, providers, territories, serviceCategories, categoryRequests, requests, tickets, invoices, payments, settlements, disputes, content, banners, ratings, supportTickets, users, auditLogs
    });
  }

  const bizReviewMatch = pathname.match(/^\/api\/admin\/businesses\/(\d+)\/review$/);
  if (method === 'POST' && bizReviewMatch) {
    const bizId = Number(bizReviewMatch[1]);
    const body = await parseBody(req);
    const biz = await db.queryOne('SELECT * FROM businesses WHERE id = ?', [bizId]);
    if (!biz) return sendJson(res, 404, { error: 'Business not found' });
    const cfg = await getConfigMap();
    const newCategory = body.category || biz.category;
    const newFee = (cfg.membership_fees && cfg.membership_fees[newCategory]) || biz.membership_fee;
    const newStatus = body.onboarding_status || biz.onboarding_status;
    await db.execute('UPDATE businesses SET onboarding_status = ?, category = ?, membership_fee = ? WHERE id = ?', [newStatus, newCategory, newFee, bizId]);
    await addNotification('customer', bizId, `Business status updated: ${newStatus}`, `Estado empresarial actualizado: ${newStatus}`, `Category: ${newCategory}.`, `Categoría: ${newCategory}.`);
    await logAudit('Platform Admin', 'admin', 'REVIEW_BUSINESS', 'business', bizId, `Status -> ${newStatus}, Category -> ${newCategory}.`);
    return sendJson(res, 200, { onboarding_status: newStatus, category: newCategory });
  }

  const provReviewMatch = pathname.match(/^\/api\/admin\/providers\/(\d+)\/review$/);
  if (method === 'POST' && provReviewMatch) {
    const provId = Number(provReviewMatch[1]);
    const body = await parseBody(req);
    const prov = await db.queryOne('SELECT * FROM providers WHERE id = ?', [provId]);
    if (!prov) return sendJson(res, 404, { error: 'Provider not found' });
    const newStatus = body.onboarding_status || prov.onboarding_status;
    const checklist = body.checklist ? JSON.stringify(body.checklist) : prov.checklist_json;
    await db.execute('UPDATE providers SET onboarding_status = ?, board_notes = ?, checklist_json = ? WHERE id = ?', [
      newStatus, body.board_notes ?? prov.board_notes, checklist, provId
    ]);
    if (Array.isArray(body.territory_ids)) {
      await db.execute('DELETE FROM provider_territories WHERE provider_id = ?', [provId]);
      for (const tid of body.territory_ids) {
        await db.execute('INSERT INTO provider_territories (provider_id, territory_id, is_exclusive) VALUES (?, ?, 0)', [provId, Number(tid)]);
      }
    }
    await addNotification('provider', provId, `Board review update: ${newStatus}`, `Revisión de junta: ${newStatus}`, body.board_notes || 'Status updated by administrator.', body.board_notes || 'Estado actualizado por administrador.');
    await logAudit('Platform Admin', 'admin', 'REVIEW_PROVIDER', 'provider', provId, `Provider board status -> ${newStatus}.`);
    return sendJson(res, 200, { onboarding_status: newStatus });
  }

  if (method === 'POST' && pathname === '/api/admin/service-categories') {
    const body = await parseBody(req);
    if (body.id) {
      await db.execute('UPDATE service_categories SET name_en = ?, name_es = ?, base_hourly_rate = ?, fixed_diagnostic_fee = ?, active = ? WHERE id = ?', [
        body.name_en, body.name_es, Number(body.base_hourly_rate), Number(body.fixed_diagnostic_fee), body.active ? 1 : 0, Number(body.id)
      ]);
      await logAudit('Platform Admin', 'admin', 'UPDATE_SERVICE_CATEGORY', 'service_category', body.id, `Updated pricing/status for ${body.name_en}.`);
      return sendJson(res, 200, { updated: true });
    }
    const r = await db.execute(
      "INSERT INTO service_categories (code, name_en, name_es, description_en, description_es, group_name, base_hourly_rate, fixed_diagnostic_fee, estimated_hours, active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)",
      [body.code || `SRV-${Math.floor(100 + Math.random() * 899)}`, body.name_en, body.name_es || body.name_en, body.description_en || '', body.description_es || body.description_en || '', body.group_name || 'Cybersecurity', Number(body.base_hourly_rate || 200000), Number(body.fixed_diagnostic_fee || 350000), Number(body.estimated_hours || 6)]
    );
    await logAudit('Platform Admin', 'admin', 'CREATE_SERVICE_CATEGORY', 'service_category', r.insertId, `Created catalogue item ${body.name_en}.`);
    return sendJson(res, 201, { id: Number(r.insertId) });
  }

  const catReqMatch = pathname.match(/^\/api\/admin\/category-requests\/(\d+)\/decide$/);
  if (method === 'POST' && catReqMatch) {
    const id = Number(catReqMatch[1]);
    const body = await parseBody(req);
    const reqRow = await db.queryOne('SELECT * FROM service_category_requests WHERE id = ?', [id]);
    if (!reqRow) return sendJson(res, 404, { error: 'Request not found' });
    const status = body.decision === 'approve' ? 'approved' : 'rejected';
    await db.execute('UPDATE service_category_requests SET status = ? WHERE id = ?', [status, id]);
    if (status === 'approved') {
      const code = `SRV-${Math.floor(100 + Math.random() * 899)}`;
      const catRes = await db.execute(
        "INSERT INTO service_categories (code, name_en, name_es, description_en, description_es, group_name, base_hourly_rate, fixed_diagnostic_fee, estimated_hours, active) VALUES (?, ?, ?, ?, ?, 'Specialized Security', 250000, 450000, 8, 1)",
        [code, reqRow.requested_name, reqRow.requested_name, reqRow.justification, reqRow.justification]
      );
      await db.execute('INSERT IGNORE INTO provider_services (provider_id, service_category_id, approved) VALUES (?, ?, 1)', [reqRow.provider_id, Number(catRes.insertId)]);
    }
    await logAudit('Platform Admin', 'admin', 'DECIDE_CATEGORY_REQUEST', 'service_category_request', id, `Category request '${reqRow.requested_name}' -> ${status}.`);
    return sendJson(res, 200, { status });
  }

  if (method === 'POST' && pathname === '/api/admin/config') {
    const body = await parseBody(req);
    for (const [k, v] of Object.entries(body)) {
      await db.execute('INSERT INTO platform_config (`key`, value, updated_at) VALUES (?, ?, NOW()) ON DUPLICATE KEY UPDATE value = VALUES(value), updated_at = NOW()', [
        k, typeof v === 'object' ? JSON.stringify(v) : String(v)
      ]);
    }
    await logAudit('Platform Admin', 'admin', 'UPDATE_PLATFORM_CONFIG', 'platform_config', 'global', `Updated keys: ${Object.keys(body).join(', ')}`);
    return sendJson(res, 200, { config: await getConfigMap() });
  }

  if (method === 'POST' && pathname === '/api/admin/content') {
    const body = await parseBody(req);
    if (body.toggle_id) {
      await db.execute("UPDATE awareness_content SET status = CASE WHEN status = 'published' THEN 'archived' ELSE 'published' END WHERE id = ?", [Number(body.toggle_id)]);
      return sendJson(res, 200, { toggled: true });
    }
    const r = await db.execute(
      "INSERT INTO awareness_content (title_en, title_es, content_type, target_category, summary_en, summary_es, body_en, body_es, resource_url, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'published')",
      [body.title_en, body.title_es || body.title_en, body.content_type || 'article', body.target_category || 'All', body.summary_en || '', body.summary_es || body.summary_en || '', body.body_en || '', body.body_es || body.body_en || '', body.resource_url || '']
    );
    await logAudit('Content Admin', 'admin', 'PUBLISH_CONTENT', 'awareness_content', r.insertId, `Published '${body.title_en}' for ${body.target_category || 'All'}.`);
    return sendJson(res, 201, { id: Number(r.insertId) });
  }

  if (method === 'POST' && pathname === '/api/admin/banners') {
    const body = await parseBody(req);
    if (body.toggle_id) {
      await db.execute('UPDATE banners SET active = CASE WHEN active = 1 THEN 0 ELSE 1 END WHERE id = ?', [Number(body.toggle_id)]);
      return sendJson(res, 200, { toggled: true });
    }
    const r = await db.execute(
      'INSERT INTO banners (title_en, title_es, subtitle_en, subtitle_es, target_category, cta_label_en, cta_label_es, link_tab, active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)',
      [body.title_en, body.title_es || body.title_en, body.subtitle_en || '', body.subtitle_es || body.subtitle_en || '', body.target_category || 'All', body.cta_label_en || 'View', body.cta_label_es || 'Ver', body.link_tab || 'catalogue']
    );
    await logAudit('Content Admin', 'admin', 'CREATE_BANNER', 'banner', r.insertId, `Created banner '${body.title_en}'.`);
    return sendJson(res, 201, { id: Number(r.insertId) });
  }

  const dispMatch = pathname.match(/^\/api\/admin\/disputes\/(\d+)\/resolve$/);
  if (method === 'POST' && dispMatch) {
    const id = Number(dispMatch[1]);
    const body = await parseBody(req);
    const d = await db.queryOne('SELECT * FROM cancellations_disputes WHERE id = ?', [id]);
    if (!d) return sendJson(res, 404, { error: 'Dispute not found' });
    await db.execute('UPDATE cancellations_disputes SET status = ?, fee_applied = ?, admin_resolution = ? WHERE id = ?', [
      body.status || 'resolved', Number(body.fee_applied || 0), body.admin_resolution || '', id
    ]);
    if (d.ticket_id && body.ticket_status) {
      await db.execute('UPDATE tickets SET status = ? WHERE id = ?', [body.ticket_status, d.ticket_id]);
    }
    await logAudit('Operations Admin', 'admin', 'RESOLVE_DISPUTE', 'cancellations_disputes', id, `Resolved dispute: ${body.admin_resolution}`);
    return sendJson(res, 200, { status: body.status || 'resolved' });
  }

  if (method === 'POST' && pathname === '/api/admin/settlements') {
    const body = await parseBody(req);
    const provId = Number(body.provider_id);
    const gross = Number(body.gross_amount || 0);
    const comm = Number(body.commission_amount || 0);
    const adj = Number(body.adjustments || 0);
    const net = gross - comm + adj;
    const cnt = await db.queryOne('SELECT COUNT(*) AS c FROM settlements');
    const batchCode = `SET-2026-${String(Number(cnt.c) + 10).padStart(3, '0')}`;
    const r = await db.execute(
      "INSERT INTO settlements (batch_code, provider_id, period_label, gross_amount, commission_amount, adjustments, net_payout, status, payout_method, external_reference, settled_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'paid', ?, ?, NOW())",
      [batchCode, provId, body.period_label || '2026-12 Quincena 1', gross, comm, adj, net, body.payout_method || 'Bank Transfer', body.external_reference || `ACH-${Math.floor(10000 + Math.random() * 89999)}`]
    );
    await addNotification('provider', provId, `Settlement batch ${batchCode} paid`, `Liquidación ${batchCode} pagada`, `Net payout ${net} COP recorded (${body.payout_method || 'Bank Transfer'}).`, `Pago neto ${net} COP registrado.`);
    await logAudit('Finance User', 'finance', 'CREATE_SETTLEMENT', 'settlement', batchCode, `Recorded payout ${net} COP to provider #${provId}.`);
    return sendJson(res, 201, { id: Number(r.insertId), batchCode, netPayout: net });
  }

  if (method === 'POST' && pathname === '/api/admin/notifications') {
    const body = await parseBody(req);
    await addNotification(body.target_role || 'customer', body.target_entity_id ? Number(body.target_entity_id) : null, body.title_en, body.title_es || body.title_en, body.message_en, body.message_es || body.message_en, body.channel || 'push');
    await logAudit('Platform Admin', 'admin', 'SEND_NOTIFICATION', 'notification', body.target_role || 'all', body.title_en);
    return sendJson(res, 201, { sent: true });
  }

  if (method === 'POST' && pathname === '/api/notifications/read') {
    const body = await parseBody(req);
    if (body.id) {
      await db.execute('UPDATE notifications SET is_read = 1 WHERE id = ?', [Number(body.id)]);
    } else {
      await db.execute('UPDATE notifications SET is_read = 1 WHERE target_role = ? AND (target_entity_id = ? OR target_entity_id IS NULL)', [body.role, body.entity_id ? Number(body.entity_id) : null]);
    }
    return sendJson(res, 200, { ok: true });
  }

  const exportMatch = pathname.match(/^\/api\/export\/([a-z_]+)$/);
  if (method === 'GET' && exportMatch) {
    const kind = exportMatch[1];
    let rows = [];
    if (kind === 'invoices') rows = await db.query('SELECT * FROM invoices ORDER BY id DESC');
    else if (kind === 'tickets') rows = await db.query('SELECT id, code, business_id, provider_id, urgency, agreed_price, additional_cost, status, created_at FROM tickets ORDER BY id DESC');
    else if (kind === 'audit') rows = await db.query('SELECT * FROM audit_logs ORDER BY id DESC');
    else if (kind === 'businesses') rows = await db.query('SELECT id, legal_name, nit, category, onboarding_status, membership_status, membership_fee FROM businesses ORDER BY id');
    else return sendJson(res, 404, { error: 'Unknown export type' });

    const headers = rows.length ? Object.keys(rows[0]) : ['empty'];
    const csvLines = [headers.join(',')].concat(rows.map(r => headers.map(h => `"${String(r[h] ?? '').replace(/"/g, '""')}"`).join(',')));
    res.writeHead(200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="cyberaware_${kind}.csv"`
    });
    return res.end(csvLines.join('\n'));
  }

  if (method === 'POST' && pathname === '/api/provider/documents') {
    const body = await parseBody(req);
    const provId = Number(body.provider_id);
    if (!provId || !body.file_name || !body.content_base64) {
      return sendJson(res, 400, { error: 'provider_id, file_name, and file content are required' });
    }
    const docId = await saveProviderDocument(provId, body.doc_type || 'compliance_cert', body);
    await logAudit('Provider', 'provider', 'UPLOAD_DOCUMENT', 'provider', provId, `Uploaded ${body.doc_type || 'document'}: ${body.file_name}`);
    return sendJson(res, 201, { id: docId });
  }

  const docMatch = pathname.match(/^\/api\/documents\/(\d+)$/);
  if (method === 'GET' && docMatch) {
    const doc = await db.queryOne('SELECT * FROM provider_documents WHERE id = ?', [Number(docMatch[1])]);
    if (!doc || !doc.file_data) return sendJson(res, 404, { error: 'Document not found' });
    res.writeHead(200, {
      'Content-Type': doc.mime_type || 'application/octet-stream',
      'Content-Disposition': `inline; filename="${doc.file_name}"`
    });
    return res.end(doc.file_data);
  }

  return sendJson(res, 404, { error: 'API route not found', url: req.url, path: pathname });
}

function serveStatic(req, res, urlObj) {
  let reqPath = urlObj.pathname === '/' ? '/index.html' : urlObj.pathname;
  const safePath = path.normalize(reqPath).replace(/^(\.\.[/\\])+/, '');
  const fullPath = path.join(PUBLIC_DIR, safePath);
  if (!fullPath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    return res.end('Forbidden');
  }
  fs.readFile(fullPath, (err, content) => {
    if (err) {
      res.writeHead(404);
      return res.end('Not found');
    }
    const ext = path.extname(fullPath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
    res.end(content);
  });
}

async function requestHandler(req, res) {
  try {
    const urlObj = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    if (urlObj.searchParams.has('__api_path')) {
      const apiPath = urlObj.searchParams.get('__api_path').replace(/^\/+/, '');
      urlObj.searchParams.delete('__api_path');
      urlObj.pathname = `/api/${apiPath}`;
    }
    if (urlObj.pathname.startsWith('/api/')) {
      return await handleApi(req, res, urlObj);
    }
    return serveStatic(req, res, urlObj);
  } catch (err) {
    console.error('Request error:', err);
    if (!res.headersSent) {
      return sendJson(res, 500, { error: err.message || 'Internal server error' });
    }
  }
}

if (require.main === module) {
  const server = http.createServer(requestHandler);
  server.listen(PORT, () => {
    console.log(`CyberAware Prototype running at http://localhost:${PORT}`);
    console.log(`Connected to MySQL/TiDB database: ${db.DB_NAME}`);
  });
}

module.exports = requestHandler;
