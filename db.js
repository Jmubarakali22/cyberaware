const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const mysql = require('mysql2/promise');

// Load local .env file if present (Vercel injects process.env directly)
function loadLocalEnv() {
  const envPath = path.join(__dirname, '.env');
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const k = trimmed.slice(0, eq).trim();
    const v = trimmed.slice(eq + 1).trim();
    if (!(k in process.env)) process.env[k] = v;
  }
}
loadLocalEnv();

const DB_HOST = process.env.DB_HOST || '';
const DB_PORT = Number(process.env.DB_PORT || 4000);
const DB_USER = process.env.DB_USER || '';
const DB_PASSWORD = process.env.DB_PASSWORD || '';
// TiDB Cloud's `sys` schema is read-only; use `cyberaware` when `sys` or unset
const RAW_DB_NAME = (process.env.DB_NAME || 'cyberaware').trim();
const DB_NAME = RAW_DB_NAME.toLowerCase() === 'sys' ? 'cyberaware' : RAW_DB_NAME;

function buildSslConfig() {
  if (process.env.DB_SSL === 'false') return undefined;
  const ssl = { minVersion: 'TLSv1.2', rejectUnauthorized: true };
  if (process.env.DB_CA_CERT) {
    ssl.ca = process.env.DB_CA_CERT;
  } else if (process.env.DB_CA_PATH && fs.existsSync(process.env.DB_CA_PATH)) {
    ssl.ca = fs.readFileSync(process.env.DB_CA_PATH, 'utf8');
  }
  return ssl;
}

let pool = null;
let initPromise = null;

function getPool() {
  if (!DB_HOST || !DB_USER || !DB_PASSWORD) {
    throw new Error('Missing database environment variables (DB_HOST, DB_USER, DB_PASSWORD). Add them in Vercel -> Project Settings -> Environment Variables.');
  }
  if (!pool) {
    pool = mysql.createPool({
      host: DB_HOST,
      port: DB_PORT,
      user: DB_USER,
      password: DB_PASSWORD,
      database: DB_NAME,
      ssl: buildSslConfig(),
      waitForConnections: true,
      connectionLimit: 5,
      maxIdle: 3,
      idleTimeout: 60000,
      enableKeepAlive: true,
      keepAliveInitialDelay: 10000,
      connectTimeout: 10000
    });
  }
  return pool;
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, 32).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, keyHex] = stored.split(':');
  const derived = crypto.scryptSync(String(password), salt, 32);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

async function initSchemaAndSeed() {
  if (!DB_HOST || !DB_USER || !DB_PASSWORD) {
    throw new Error('Missing database environment variables (DB_HOST, DB_USER, DB_PASSWORD). Add them in Vercel -> Project Settings -> Environment Variables.');
  }
  // Ensure database exists first via bootstrap connection
  const boot = await mysql.createConnection({
    host: DB_HOST,
    port: DB_PORT,
    user: DB_USER,
    password: DB_PASSWORD,
    database: 'test',
    ssl: buildSslConfig(),
    connectTimeout: 10000
  });
  try {
    await boot.query(`CREATE DATABASE IF NOT EXISTS \`${DB_NAME}\``);
  } finally {
    await boot.end();
  }

  const p = getPool();

  const ddlStatements = [
    `CREATE TABLE IF NOT EXISTS territories (
      id INT AUTO_INCREMENT PRIMARY KEY,
      name VARCHAR(150) NOT NULL,
      department VARCHAR(150) NOT NULL,
      region_code VARCHAR(32) NOT NULL UNIQUE,
      exclusivity_mode VARCHAR(32) NOT NULL DEFAULT 'open',
      active TINYINT(1) NOT NULL DEFAULT 1
    )`,
    `CREATE TABLE IF NOT EXISTS businesses (
      id INT AUTO_INCREMENT PRIMARY KEY,
      legal_name VARCHAR(255) NOT NULL,
      nit VARCHAR(64) NOT NULL UNIQUE,
      primary_contact VARCHAR(150) NOT NULL,
      email VARCHAR(180) NOT NULL,
      phone VARCHAR(64) NOT NULL,
      address VARCHAR(255) NOT NULL,
      territory_id INT NOT NULL,
      category VARCHAR(32) NOT NULL DEFAULT 'Micro',
      classification_mode VARCHAR(32) NOT NULL DEFAULT 'auto',
      questionnaire_json TEXT NOT NULL,
      onboarding_status VARCHAR(32) NOT NULL DEFAULT 'pending_review',
      membership_status VARCHAR(32) NOT NULL DEFAULT 'pending_payment',
      membership_fee BIGINT NOT NULL DEFAULT 480000,
      membership_renewal_date VARCHAR(32) NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (territory_id) REFERENCES territories(id)
    )`,
    `CREATE TABLE IF NOT EXISTS business_locations (
      id INT AUTO_INCREMENT PRIMARY KEY,
      business_id INT NOT NULL,
      label VARCHAR(180) NOT NULL,
      address VARCHAR(255) NOT NULL,
      territory_id INT NOT NULL,
      is_primary TINYINT(1) NOT NULL DEFAULT 0,
      FOREIGN KEY (business_id) REFERENCES businesses(id),
      FOREIGN KEY (territory_id) REFERENCES territories(id)
    )`,
    `CREATE TABLE IF NOT EXISTS providers (
      id INT AUTO_INCREMENT PRIMARY KEY,
      legal_name VARCHAR(255) NOT NULL,
      nit VARCHAR(64) NOT NULL UNIQUE,
      primary_contact VARCHAR(150) NOT NULL,
      email VARCHAR(180) NOT NULL,
      phone VARCHAR(64) NOT NULL,
      summary TEXT NOT NULL,
      onboarding_status VARCHAR(32) NOT NULL DEFAULT 'pending_review',
      board_notes TEXT NOT NULL,
      checklist_json TEXT NOT NULL,
      membership_status VARCHAR(32) NOT NULL DEFAULT 'pending_payment',
      membership_fee BIGINT NOT NULL DEFAULT 1200000,
      membership_renewal_date VARCHAR(32) NULL,
      rating_avg DOUBLE NOT NULL DEFAULT 5.0,
      completed_jobs INT NOT NULL DEFAULT 0,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE TABLE IF NOT EXISTS provider_documents (
      id INT AUTO_INCREMENT PRIMARY KEY,
      provider_id INT NOT NULL,
      doc_type VARCHAR(64) NOT NULL,
      file_name VARCHAR(255) NOT NULL,
      mime_type VARCHAR(120) NOT NULL DEFAULT 'application/octet-stream',
      file_size INT NOT NULL DEFAULT 0,
      storage_path VARCHAR(255) NOT NULL DEFAULT '',
      file_data LONGBLOB NULL,
      uploaded_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (provider_id) REFERENCES providers(id)
    )`,
    `CREATE TABLE IF NOT EXISTS provider_territories (
      id INT AUTO_INCREMENT PRIMARY KEY,
      provider_id INT NOT NULL,
      territory_id INT NOT NULL,
      is_exclusive TINYINT(1) NOT NULL DEFAULT 0,
      UNIQUE KEY uniq_prov_terr (provider_id, territory_id),
      FOREIGN KEY (provider_id) REFERENCES providers(id),
      FOREIGN KEY (territory_id) REFERENCES territories(id)
    )`,
    `CREATE TABLE IF NOT EXISTS service_categories (
      id INT AUTO_INCREMENT PRIMARY KEY,
      code VARCHAR(32) NOT NULL UNIQUE,
      name_en VARCHAR(200) NOT NULL,
      name_es VARCHAR(200) NOT NULL,
      description_en TEXT NOT NULL,
      description_es TEXT NOT NULL,
      group_name VARCHAR(120) NOT NULL,
      base_hourly_rate BIGINT NOT NULL,
      fixed_diagnostic_fee BIGINT NOT NULL,
      estimated_hours INT NOT NULL DEFAULT 4,
      active TINYINT(1) NOT NULL DEFAULT 1
    )`,
    `CREATE TABLE IF NOT EXISTS provider_services (
      id INT AUTO_INCREMENT PRIMARY KEY,
      provider_id INT NOT NULL,
      service_category_id INT NOT NULL,
      approved TINYINT(1) NOT NULL DEFAULT 1,
      UNIQUE KEY uniq_prov_srv (provider_id, service_category_id),
      FOREIGN KEY (provider_id) REFERENCES providers(id),
      FOREIGN KEY (service_category_id) REFERENCES service_categories(id)
    )`,
    `CREATE TABLE IF NOT EXISTS service_category_requests (
      id INT AUTO_INCREMENT PRIMARY KEY,
      provider_id INT NOT NULL,
      requested_name VARCHAR(200) NOT NULL,
      justification TEXT NOT NULL,
      status VARCHAR(32) NOT NULL DEFAULT 'pending',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (provider_id) REFERENCES providers(id)
    )`,
    `CREATE TABLE IF NOT EXISTS users (
      id INT AUTO_INCREMENT PRIMARY KEY,
      email VARCHAR(180) NOT NULL UNIQUE,
      password_hash VARCHAR(255) NOT NULL DEFAULT '',
      full_name VARCHAR(255) NOT NULL,
      role VARCHAR(32) NOT NULL,
      entity_id INT NULL,
      status VARCHAR(32) NOT NULL DEFAULT 'active',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE TABLE IF NOT EXISTS platform_config (
      \`key\` VARCHAR(100) PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE TABLE IF NOT EXISTS service_requests (
      id INT AUTO_INCREMENT PRIMARY KEY,
      code VARCHAR(32) NOT NULL UNIQUE,
      business_id INT NOT NULL,
      location_id INT NOT NULL,
      territory_id INT NOT NULL,
      urgency VARCHAR(32) NOT NULL DEFAULT 'Normal',
      preferred_timing VARCHAR(120) NOT NULL DEFAULT '',
      title VARCHAR(255) NOT NULL,
      description TEXT NOT NULL,
      status VARCHAR(32) NOT NULL DEFAULT 'open',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (business_id) REFERENCES businesses(id),
      FOREIGN KEY (location_id) REFERENCES business_locations(id),
      FOREIGN KEY (territory_id) REFERENCES territories(id)
    )`,
    `CREATE TABLE IF NOT EXISTS request_items (
      id INT AUTO_INCREMENT PRIMARY KEY,
      request_id INT NOT NULL,
      service_category_id INT NOT NULL,
      status VARCHAR(32) NOT NULL DEFAULT 'awaiting_quotes',
      FOREIGN KEY (request_id) REFERENCES service_requests(id),
      FOREIGN KEY (service_category_id) REFERENCES service_categories(id)
    )`,
    `CREATE TABLE IF NOT EXISTS quotations (
      id INT AUTO_INCREMENT PRIMARY KEY,
      request_id INT NOT NULL,
      request_item_id INT NOT NULL,
      provider_id INT NOT NULL,
      proposed_price BIGINT NOT NULL,
      estimated_hours INT NOT NULL,
      availability_note VARCHAR(255) NOT NULL,
      notes TEXT NOT NULL,
      status VARCHAR(32) NOT NULL DEFAULT 'submitted',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (request_id) REFERENCES service_requests(id),
      FOREIGN KEY (request_item_id) REFERENCES request_items(id),
      FOREIGN KEY (provider_id) REFERENCES providers(id)
    )`,
    `CREATE TABLE IF NOT EXISTS tickets (
      id INT AUTO_INCREMENT PRIMARY KEY,
      code VARCHAR(32) NOT NULL UNIQUE,
      request_id INT NOT NULL,
      request_item_id INT NOT NULL,
      quotation_id INT NOT NULL,
      business_id INT NOT NULL,
      provider_id INT NOT NULL,
      location_id INT NOT NULL,
      service_category_id INT NOT NULL,
      urgency VARCHAR(32) NOT NULL,
      agreed_price BIGINT NOT NULL,
      urgency_surcharge BIGINT NOT NULL DEFAULT 0,
      deposit_amount BIGINT NOT NULL DEFAULT 0,
      deposit_paid BIGINT NOT NULL DEFAULT 0,
      diagnosis_notes TEXT NOT NULL,
      proposed_tasks_json TEXT NOT NULL,
      additional_hours DOUBLE NOT NULL DEFAULT 0,
      additional_cost BIGINT NOT NULL DEFAULT 0,
      additional_work_status VARCHAR(32) NOT NULL DEFAULT 'none',
      additional_work_history_json TEXT NOT NULL,
      actual_hours DOUBLE NOT NULL DEFAULT 0,
      execution_notes TEXT NOT NULL,
      completion_notes TEXT NOT NULL,
      deliverables_json TEXT NOT NULL,
      status VARCHAR(48) NOT NULL DEFAULT 'assigned',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (request_id) REFERENCES service_requests(id),
      FOREIGN KEY (request_item_id) REFERENCES request_items(id),
      FOREIGN KEY (quotation_id) REFERENCES quotations(id),
      FOREIGN KEY (business_id) REFERENCES businesses(id),
      FOREIGN KEY (provider_id) REFERENCES providers(id),
      FOREIGN KEY (location_id) REFERENCES business_locations(id),
      FOREIGN KEY (service_category_id) REFERENCES service_categories(id)
    )`,
    `CREATE TABLE IF NOT EXISTS invoices (
      id INT AUTO_INCREMENT PRIMARY KEY,
      invoice_number VARCHAR(48) NOT NULL UNIQUE,
      ticket_id INT NOT NULL,
      business_id INT NOT NULL,
      provider_id INT NOT NULL,
      base_amount BIGINT NOT NULL,
      additional_amount BIGINT NOT NULL DEFAULT 0,
      urgency_surcharge BIGINT NOT NULL DEFAULT 0,
      subtotal BIGINT NOT NULL,
      tax_iva BIGINT NOT NULL,
      total_amount BIGINT NOT NULL,
      deposit_paid BIGINT NOT NULL DEFAULT 0,
      balance_due BIGINT NOT NULL,
      commission_rate DOUBLE NOT NULL,
      platform_commission BIGINT NOT NULL,
      provider_net_payable BIGINT NOT NULL,
      status VARCHAR(32) NOT NULL DEFAULT 'deposit_pending',
      issued_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (ticket_id) REFERENCES tickets(id),
      FOREIGN KEY (business_id) REFERENCES businesses(id),
      FOREIGN KEY (provider_id) REFERENCES providers(id)
    )`,
    `CREATE TABLE IF NOT EXISTS payments (
      id INT AUTO_INCREMENT PRIMARY KEY,
      reference VARCHAR(64) NOT NULL UNIQUE,
      invoice_id INT NULL,
      business_id INT NULL,
      provider_id INT NULL,
      payment_type VARCHAR(48) NOT NULL,
      gateway VARCHAR(64) NOT NULL,
      amount BIGINT NOT NULL,
      status VARCHAR(32) NOT NULL DEFAULT 'completed',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE TABLE IF NOT EXISTS settlements (
      id INT AUTO_INCREMENT PRIMARY KEY,
      batch_code VARCHAR(48) NOT NULL UNIQUE,
      provider_id INT NOT NULL,
      period_label VARCHAR(120) NOT NULL,
      gross_amount BIGINT NOT NULL,
      commission_amount BIGINT NOT NULL,
      adjustments BIGINT NOT NULL DEFAULT 0,
      net_payout BIGINT NOT NULL,
      status VARCHAR(32) NOT NULL DEFAULT 'pending',
      payout_method VARCHAR(64) NOT NULL DEFAULT 'Bank Transfer',
      external_reference VARCHAR(120) NOT NULL DEFAULT '',
      settled_at DATETIME NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (provider_id) REFERENCES providers(id)
    )`,
    `CREATE TABLE IF NOT EXISTS cancellations_disputes (
      id INT AUTO_INCREMENT PRIMARY KEY,
      ticket_id INT NULL,
      request_id INT NULL,
      raised_by_role VARCHAR(32) NOT NULL,
      raised_by_id INT NOT NULL,
      type VARCHAR(32) NOT NULL,
      reason TEXT NOT NULL,
      fee_applied BIGINT NOT NULL DEFAULT 0,
      status VARCHAR(32) NOT NULL DEFAULT 'open',
      admin_resolution TEXT NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE TABLE IF NOT EXISTS ratings (
      id INT AUTO_INCREMENT PRIMARY KEY,
      ticket_id INT NOT NULL UNIQUE,
      business_id INT NOT NULL,
      provider_id INT NOT NULL,
      score INT NOT NULL,
      comment TEXT NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (ticket_id) REFERENCES tickets(id)
    )`,
    `CREATE TABLE IF NOT EXISTS awareness_content (
      id INT AUTO_INCREMENT PRIMARY KEY,
      title_en VARCHAR(255) NOT NULL,
      title_es VARCHAR(255) NOT NULL,
      content_type VARCHAR(32) NOT NULL,
      target_category VARCHAR(32) NOT NULL DEFAULT 'All',
      summary_en TEXT NOT NULL,
      summary_es TEXT NOT NULL,
      body_en TEXT NOT NULL,
      body_es TEXT NOT NULL,
      resource_url VARCHAR(255) NOT NULL DEFAULT '',
      status VARCHAR(32) NOT NULL DEFAULT 'published',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE TABLE IF NOT EXISTS banners (
      id INT AUTO_INCREMENT PRIMARY KEY,
      title_en VARCHAR(255) NOT NULL,
      title_es VARCHAR(255) NOT NULL,
      subtitle_en TEXT NOT NULL,
      subtitle_es TEXT NOT NULL,
      target_category VARCHAR(32) NOT NULL DEFAULT 'All',
      cta_label_en VARCHAR(64) NOT NULL,
      cta_label_es VARCHAR(64) NOT NULL,
      link_tab VARCHAR(64) NOT NULL DEFAULT 'catalogue',
      active TINYINT(1) NOT NULL DEFAULT 1,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE TABLE IF NOT EXISTS notifications (
      id INT AUTO_INCREMENT PRIMARY KEY,
      target_role VARCHAR(32) NOT NULL,
      target_entity_id INT NULL,
      title_en VARCHAR(255) NOT NULL,
      title_es VARCHAR(255) NOT NULL,
      message_en TEXT NOT NULL,
      message_es TEXT NOT NULL,
      channel VARCHAR(32) NOT NULL DEFAULT 'in_app',
      is_read TINYINT(1) NOT NULL DEFAULT 0,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE TABLE IF NOT EXISTS support_tickets (
      id INT AUTO_INCREMENT PRIMARY KEY,
      code VARCHAR(32) NOT NULL UNIQUE,
      user_role VARCHAR(32) NOT NULL,
      entity_id INT NOT NULL,
      reference_code VARCHAR(64) NOT NULL DEFAULT '',
      subject VARCHAR(255) NOT NULL,
      details TEXT NOT NULL,
      client_confirmed TINYINT(1) NOT NULL DEFAULT 1,
      status VARCHAR(32) NOT NULL DEFAULT 'open',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE TABLE IF NOT EXISTS audit_logs (
      id INT AUTO_INCREMENT PRIMARY KEY,
      actor_name VARCHAR(150) NOT NULL,
      actor_role VARCHAR(32) NOT NULL,
      action VARCHAR(64) NOT NULL,
      entity_type VARCHAR(64) NOT NULL,
      entity_id VARCHAR(64) NOT NULL,
      details TEXT NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`
  ];

  for (const ddl of ddlStatements) {
    await p.query(ddl);
  }

  const [[{ cnt }]] = await p.query('SELECT COUNT(*) AS cnt FROM territories');
  if (cnt > 0) return;

  const conn = await p.getConnection();
  try {
    await conn.beginTransaction();

    // 1. Config
    const configs = [
      ['commission_rate', '0.15'],
      ['tax_rate_iva', '0.19'],
      ['deposit_percentage', '0.30'],
      ['urgency_normal_surcharge', '0.00'],
      ['urgency_urgent_surcharge', '0.25'],
      ['urgency_critical_surcharge', '0.50'],
      ['sla_normal_hours', '48'],
      ['sla_urgent_hours', '12'],
      ['sla_critical_hours', '4'],
      ['currency', 'COP'],
      ['mvp_language', 'es'],
      ['membership_fees', JSON.stringify({ Micro: 480000, Medium: 1450000, Enterprise: 3600000, Provider: 1200000 })],
      ['classification_rules', JSON.stringify({ micro_max_employees: 10, medium_max_employees: 200, require_admin_review_for_enterprise: true })]
    ];
    for (const [k, v] of configs) {
      await conn.query('INSERT INTO platform_config (`key`, value) VALUES (?, ?)', [k, v]);
    }

    // 2. Territories
    const territories = [
      ['Bogotá D.C.', 'Cundinamarca', 'BOG', 'open', 1],
      ['Medellín & Valle de Aburrá', 'Antioquia', 'MDE', 'open', 1],
      ['Cali', 'Valle del Cauca', 'CLO', 'exclusive', 1],
      ['Barranquilla', 'Atlántico', 'BAQ', 'open', 1],
      ['Bucaramanga', 'Santander', 'BGA', 'open', 1]
    ];
    for (const t of territories) {
      await conn.query('INSERT INTO territories (name, department, region_code, exclusivity_mode, active) VALUES (?, ?, ?, ?, ?)', t);
    }

    // 3. Service Categories
    const categories = [
      ['SRV-VULN', 'Vulnerability Assessment & Pentesting', 'Evaluación de Vulnerabilidades y Pentesting', 'External/internal network scanning, OWASP web testing and prioritized remediation report.', 'Escaneo de red externa/interna, pruebas web OWASP e informe priorizado de remediación.', 'Offensive Security', 240000, 450000, 8, 1],
      ['SRV-INC', 'Incident Response & Ransomware Containment', 'Respuesta a Incidentes y Contención', 'Immediate containment, forensic triage, malware eradication and recovery checklist.', 'Contención inmediata, triaje forense, erradicación de malware y plan de recuperación.', 'Incident & SOC', 320000, 600000, 6, 1],
      ['SRV-CLOUD', 'Cloud & M365 Security Hardening', 'Endurecimiento Cloud y Microsoft 365', 'IAM policies, MFA enforcement, conditional access, and backup resilience audit.', 'Políticas IAM, MFA obligatorio, acceso condicional y auditoría de respaldos.', 'Cloud & Infrastructure', 210000, 350000, 6, 1],
      ['SRV-COMP', 'Ley 1581 & ISO 27001 Readiness', 'Cumplimiento Ley 1581 e ISO 27001', 'Colombian data protection gap assessment, policies, and risk matrix setup.', 'Diagnóstico de brechas Ley 1581 de Colombia, políticas y matriz de riesgos.', 'Governance & Compliance', 195000, 400000, 10, 1],
      ['SRV-ENDP', 'Endpoint & Firewall Protection Setup', 'Protección Endpoint y Firewall', 'Next-gen EDR deployment, perimeter firewall rules and secure VPN configuration.', 'Despliegue de EDR, reglas de firewall perimetral y configuración segura de VPN.', 'Network & Endpoint', 180000, 300000, 5, 1]
    ];
    for (const c of categories) {
      await conn.query(
        'INSERT INTO service_categories (code, name_en, name_es, description_en, description_es, group_name, base_hourly_rate, fixed_diagnostic_fee, estimated_hours, active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        c
      );
    }

    // 4. Businesses & Locations
    const businesses = [
      ['Café Andino Exportaciones S.A.S.', '900.412.881-3', 'Camila Restrepo', 'camila@cafeandino.co', '+57 310 554 9021', 'Cra 11 # 93-46, Bogotá', 1, 'Medium', 'auto', JSON.stringify({ employees: 68, endpoints: 75, handles_pii: true, cloud_workloads: true }), 'approved', 'active', 1450000, '2027-11-15'],
      ['Distribuidora Paisa Digital S.A.S.', '901.209.334-7', 'Mateo Gómez', 'mateo@paisadigital.co', '+57 300 812 4409', 'Av. El Poblado # 14-80, Medellín', 2, 'Micro', 'auto', JSON.stringify({ employees: 8, endpoints: 10, handles_pii: true, cloud_workloads: false }), 'approved', 'active', 480000, '2027-10-01'],
      ['Logística Valle Cauca S.A.', '800.991.512-1', 'Valentina Ortiz', 'v.ortiz@logisticavalle.co', '+57 315 771 2300', 'Calle 5 # 38-25, Cali', 3, 'Enterprise', 'manual_review', JSON.stringify({ employees: 340, endpoints: 380, handles_pii: true, cloud_workloads: true }), 'pending_review', 'pending_payment', 3600000, '2027-12-14']
    ];
    for (const b of businesses) {
      await conn.query(
        'INSERT INTO businesses (legal_name, nit, primary_contact, email, phone, address, territory_id, category, classification_mode, questionnaire_json, onboarding_status, membership_status, membership_fee, membership_renewal_date) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        b
      );
    }
    const locations = [
      [1, 'Sede Principal Bogotá (Chapinero)', 'Cra 11 # 93-46, Bogotá D.C.', 1, 1],
      [1, 'Planta Tostadora Medellín', 'Calle 30 # 55-120, Medellín', 2, 0],
      [2, 'Oficina El Poblado', 'Av. El Poblado # 14-80, Medellín', 2, 1],
      [3, 'Centro Logístico Cali', 'Calle 5 # 38-25, Cali', 3, 1]
    ];
    for (const l of locations) {
      await conn.query('INSERT INTO business_locations (business_id, label, address, territory_id, is_primary) VALUES (?, ?, ?, ?, ?)', l);
    }

    // 5. Providers
    const providers = [
      ['CiberEscudo Colombia S.A.S.', '900.778.120-5', 'Andrés Felipe Vargas', 'af.vargas@ciberescudo.co', '+57 311 402 8890', 'ISO 27001 certified MSSP & CSIRT team serving Bogotá and Medellín since 2019.', 'approved', 'Verified Chamber of Commerce, ISO 27001 Lead Auditor certs, and civil liability policy.', JSON.stringify({ chamber_commerce: true, rut_nit: true, iso_cert: true, insurance_policy: true, technical_interview: true }), 'active', 1200000, '2027-09-30', 4.9, 28],
      ['Andes SecOps Ltda.', '901.045.672-9', 'Lucía Mendoza', 'lmendoza@andessecops.co', '+57 318 900 1122', 'Specialists in cloud hardening, M365 Zero Trust and vulnerability pentesting across Colombia.', 'approved', 'All legal & technical compliance checks passed.', JSON.stringify({ chamber_commerce: true, rut_nit: true, iso_cert: true, insurance_policy: true, technical_interview: true }), 'active', 1200000, '2027-08-20', 4.7, 19],
      ['Caribe Cyber Defense S.A.S.', '901.665.019-2', 'Jorge Herrera', 'jherrera@caribecyber.co', '+57 301 550 7781', 'Regional cybersecurity consultancy based in Barranquilla, expanding to national SOC coverage.', 'pending_review', 'Awaiting updated professional indemnity certificate for board sign-off.', JSON.stringify({ chamber_commerce: true, rut_nit: true, iso_cert: false, insurance_policy: false, technical_interview: true }), 'pending_payment', 1200000, null, 5.0, 0]
    ];
    for (const pr of providers) {
      await conn.query(
        'INSERT INTO providers (legal_name, nit, primary_contact, email, phone, summary, onboarding_status, board_notes, checklist_json, membership_status, membership_fee, membership_renewal_date, rating_avg, completed_jobs) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        pr
      );
    }

    for (const pt of [[1, 1, 0], [1, 2, 0], [2, 1, 0], [2, 3, 1], [3, 4, 0]]) {
      await conn.query('INSERT INTO provider_territories (provider_id, territory_id, is_exclusive) VALUES (?, ?, ?)', pt);
    }
    for (const sid of [1, 2, 3, 5]) await conn.query('INSERT INTO provider_services (provider_id, service_category_id, approved) VALUES (1, ?, 1)', [sid]);
    for (const sid of [1, 3, 4]) await conn.query('INSERT INTO provider_services (provider_id, service_category_id, approved) VALUES (2, ?, 1)', [sid]);
    for (const sid of [3, 5]) await conn.query('INSERT INTO provider_services (provider_id, service_category_id, approved) VALUES (3, ?, 1)', [sid]);

    await conn.query('INSERT INTO service_category_requests (provider_id, requested_name, justification, status) VALUES (1, ?, ?, ?)', [
      'OT/ICS Industrial Security Audit', 'Increasing demand from manufacturing clients in Medellín and Bogotá.', 'pending'
    ]);

    // 6. Users
    const demoPass = hashPassword('demo1234');
    const users = [
      ['camila@cafeandino.co', demoPass, 'Camila Restrepo (Café Andino - Medium)', 'customer', 1, 'active'],
      ['mateo@paisadigital.co', demoPass, 'Mateo Gómez (Paisa Digital - Micro)', 'customer', 2, 'active'],
      ['v.ortiz@logisticavalle.co', demoPass, 'Valentina Ortiz (Logística Valle - Pending)', 'customer', 3, 'active'],
      ['af.vargas@ciberescudo.co', demoPass, 'Andrés Vargas (CiberEscudo Colombia)', 'provider', 1, 'active'],
      ['lmendoza@andessecops.co', demoPass, 'Lucía Mendoza (Andes SecOps)', 'provider', 2, 'active'],
      ['jherrera@caribecyber.co', demoPass, 'Jorge Herrera (Caribe Cyber - Pending)', 'provider', 3, 'active'],
      ['admin@cyberaware.co', demoPass, 'Sofía Morales (Platform Admin)', 'admin', null, 'active'],
      ['finanzas@cyberaware.co', demoPass, 'Carlos Rueda (Finance & Settlements)', 'finance', null, 'active']
    ];
    for (const u of users) {
      await conn.query('INSERT INTO users (email, password_hash, full_name, role, entity_id, status) VALUES (?, ?, ?, ?, ?, ?)', u);
    }

    // 7. Requests, Items, Quotations, Tickets, Invoices, Payments
    await conn.query(
      'INSERT INTO service_requests (id, code, business_id, location_id, territory_id, urgency, preferred_timing, title, description, status) VALUES (1, ?, 1, 1, 1, ?, ?, ?, ?, ?)',
      ['REQ-2026-001', 'Urgent', 'This week (afternoon)', 'Auditoría Web y Endurecimiento M365', 'Detectamos intentos de phishing a gerencia y necesitamos pruebas de penetración en nuestro portal y refuerzo de MFA en Microsoft 365.', 'partially_accepted']
    );
    await conn.query("INSERT INTO request_items (id, request_id, service_category_id, status) VALUES (1, 1, 1, 'accepted'), (2, 1, 3, 'quoted')");
    await conn.query(
      'INSERT INTO quotations (id, request_id, request_item_id, provider_id, proposed_price, estimated_hours, availability_note, notes, status) VALUES (1, 1, 1, 1, 2150000, 8, ?, ?, ?)',
      ['Inicio en 24h', 'Incluye escaneo OWASP Top 10, pruebas manuales y sesión de entrega.', 'accepted']
    );
    await conn.query(
      'INSERT INTO quotations (id, request_id, request_item_id, provider_id, proposed_price, estimated_hours, availability_note, notes, status) VALUES (2, 1, 1, 2, 2380000, 9, ?, ?, ?)',
      ['Inicio en 48h', 'Pentest caja gris + revisión de API REST.', 'declined']
    );
    await conn.query(
      'INSERT INTO quotations (id, request_id, request_item_id, provider_id, proposed_price, estimated_hours, availability_note, notes, status) VALUES (3, 1, 2, 1, 1520000, 6, ?, ?, ?)',
      ['Disponible mañana 9:00 AM', 'Configuración de acceso condicional, MFA FIDO2 y políticas DLP.', 'submitted']
    );
    await conn.query(
      'INSERT INTO quotations (id, request_id, request_item_id, provider_id, proposed_price, estimated_hours, availability_note, notes, status) VALUES (4, 1, 2, 2, 1390000, 6, ?, ?, ?)',
      ['Inicio inmediato remoto', 'Hardening completo de Entra ID, Exchange Online y SharePoint.', 'submitted']
    );

    await conn.query(
      'INSERT INTO service_requests (id, code, business_id, location_id, territory_id, urgency, preferred_timing, title, description, status) VALUES (2, ?, 2, 3, 2, ?, ?, ?, ?, ?)',
      ['REQ-2026-002', 'Critical', 'Inmediato', 'Posible infección ransomware en servidor local', 'Dos equipos de contabilidad muestran archivos cifrados con extensión desconocida.', 'open']
    );
    await conn.query("INSERT INTO request_items (id, request_id, service_category_id, status) VALUES (3, 2, 2, 'awaiting_quotes')");

    await conn.query(
      `INSERT INTO tickets (id, code, request_id, request_item_id, quotation_id, business_id, provider_id, location_id, service_category_id, urgency, agreed_price, urgency_surcharge, deposit_amount, deposit_paid, diagnosis_notes, proposed_tasks_json, additional_hours, additional_cost, additional_work_status, additional_work_history_json, actual_hours, execution_notes, completion_notes, deliverables_json, status)
       VALUES (1, 'TK-2026-001', 1, 1, 1, 1, 1, 1, 1, 'Urgent', 2150000, 537500, 806250, 806250, ?, ?, 4, 960000, 'pending_approval', ?, 5, ?, '', '[]', 'awaiting_work_approval')`,
      [
        'Durante el escaneo inicial se detectó un subdominio legado de facturación expuesto sin WAF con 2 endpoints vulnerables a SQLi.',
        JSON.stringify([
          { task: 'Pruebas de intrusión en subdominio legado de facturación', hours: 2.5, cost: 600000 },
          { task: 'Validación de parches SQLi y reglas WAF', hours: 1.5, cost: 360000 }
        ]),
        JSON.stringify([
          { timestamp: new Date(Date.now() - 6 * 3600 * 1000).toISOString(), actor: 'CiberEscudo Colombia S.A.S.', action: 'proposed', note: '4h adicionales solicitadas para subdominio legado (+$960.000 COP)' }
        ]),
        'Pruebas completadas en portal principal; en espera de aprobación para auditar subdominio legado.'
      ]
    );

    await conn.query(
      `INSERT INTO tickets (id, code, request_id, request_item_id, quotation_id, business_id, provider_id, location_id, service_category_id, urgency, agreed_price, urgency_surcharge, deposit_amount, deposit_paid, diagnosis_notes, proposed_tasks_json, additional_hours, additional_cost, additional_work_status, additional_work_history_json, actual_hours, execution_notes, completion_notes, deliverables_json, status)
       VALUES (2, 'TK-2026-000', 1, 1, 1, 2, 1, 3, 5, 'Normal', 1200000, 0, 360000, 360000, ?, '[]', 0, 0, 'none', '[]', 5, ?, ?, ?, 'completed')`,
      [
        'Firewall perimetral con firmware desactualizado y puertos RDP expuestos.',
        'Despliegue de EDR en 10 equipos y cierre de puerto 3389 con VPN SSL.',
        'Servicio completado a satisfacción. Se adjunta guía de acceso VPN para empleados.',
        JSON.stringify(['Informe_Hardening_Firewall_PaisaDigital.pdf', 'Politica_VPN_MFA.pdf'])
      ]
    );

    await conn.query(
      "INSERT INTO invoices (id, invoice_number, ticket_id, business_id, provider_id, base_amount, additional_amount, urgency_surcharge, subtotal, tax_iva, total_amount, deposit_paid, balance_due, commission_rate, platform_commission, provider_net_payable, status) VALUES (1, 'FAC-2026-0002', 1, 1, 1, 2150000, 0, 537500, 2687500, 510625, 3198125, 806250, 2391875, 0.15, 403125, 2284375, 'deposit_paid')"
    );
    await conn.query(
      "INSERT INTO invoices (id, invoice_number, ticket_id, business_id, provider_id, base_amount, additional_amount, urgency_surcharge, subtotal, tax_iva, total_amount, deposit_paid, balance_due, commission_rate, platform_commission, provider_net_payable, status) VALUES (2, 'FAC-2026-0001', 2, 2, 1, 1200000, 0, 0, 1200000, 228000, 1428000, 360000, 0, 0.15, 180000, 1020000, 'paid')"
    );

    const payments = [
      ['PSE-8841201', null, 1, null, 'membership_customer', 'PSE Colombia', 1450000, 'completed'],
      ['WOMPI-773190', null, 2, null, 'membership_customer', 'Wompi Card', 480000, 'completed'],
      ['PSE-9910421', null, null, 1, 'membership_provider', 'PSE Colombia', 1200000, 'completed'],
      ['PSE-1044219', 2, 2, 1, 'deposit', 'PSE Colombia', 360000, 'completed'],
      ['PSE-1044880', 2, 2, 1, 'balance', 'PSE Colombia', 1068000, 'completed'],
      ['WOMPI-209113', 1, 1, 1, 'deposit', 'Wompi Card', 806250, 'completed']
    ];
    for (const pay of payments) {
      await conn.query('INSERT INTO payments (reference, invoice_id, business_id, provider_id, payment_type, gateway, amount, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', pay);
    }

    await conn.query(
      "INSERT INTO settlements (batch_code, provider_id, period_label, gross_amount, commission_amount, adjustments, net_payout, status, payout_method, external_reference, settled_at) VALUES ('SET-2026-11-Q2', 1, '2026-11 Quincena 2', 1200000, 180000, 0, 1020000, 'paid', 'Bank Transfer', 'ACH-BANCOLOMBIA-99812', NOW())"
    );
    await conn.query(
      "INSERT INTO ratings (ticket_id, business_id, provider_id, score, comment) VALUES (2, 2, 1, 5, 'Excelente atención y claridad en la configuración de VPN para nuestro equipo.')"
    );

    await conn.query(
      "INSERT INTO awareness_content (title_en, title_es, content_type, target_category, summary_en, summary_es, body_en, body_es, resource_url, status) VALUES ('5 Essential Steps Against Phishing on WhatsApp & Email', '5 Pasos Esenciales contra el Phishing en WhatsApp y Correo', 'tip', 'Micro', 'Practical daily habits for small Colombian teams.', 'Hábitos diarios para pymes colombianas.', 'Always verify sender domain and enable 2FA.', 'Verifique el dominio del remitente y active 2FA.', 'https://cyberaware.co/guias/phishing-pymes', 'published')"
    );
    await conn.query(
      "INSERT INTO banners (title_en, title_es, subtitle_en, subtitle_es, target_category, cta_label_en, cta_label_es, link_tab, active) VALUES ('DIAN Phishing Alert — December 2026', 'Alerta de Phishing DIAN — Diciembre 2026', 'Protect your team from fraudulent tax notice emails circulating in Colombia.', 'Proteja a su equipo de correos fraudulentos circulando en Colombia.', 'All', 'Explore Catalogue', 'Ver Catálogo', 'catalogue', 1)"
    );

    const notifs = [
      ['customer', 1, 'Additional work approval requested', 'Aprobación de trabajo adicional', 'Ticket TK-2026-001 requires your review for +4h ($960.000 COP).', 'El ticket TK-2026-001 requiere su revisión por +4h ($960.000 COP).', 'push', 0],
      ['customer', 1, '2 new quotations received', '2 nuevas cotizaciones recibidas', 'Compare provider quotes for Cloud & M365 Security Hardening.', 'Compare cotizaciones para Endurecimiento Cloud y Microsoft 365.', 'in_app', 0],
      ['provider', 1, 'Critical request in Medellín!', '¡Solicitud Crítica en Medellín!', 'REQ-2026-002 (Incident Response) matches your territory and capabilities.', 'REQ-2026-002 (Respuesta a Incidentes) coincide con su territorio y capacidades.', 'push', 0],
      ['admin', null, 'Pending onboarding approvals', 'Aprobaciones de ingreso pendientes', '1 Enterprise business and 1 provider await board/admin review.', '1 empresa Enterprise y 1 proveedor esperan revisión administrativa.', 'in_app', 0]
    ];
    for (const n of notifs) {
      await conn.query('INSERT INTO notifications (target_role, target_entity_id, title_en, title_es, message_en, message_es, channel, is_read) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', n);
    }

    await conn.query(
      "INSERT INTO support_tickets (code, user_role, entity_id, reference_code, subject, details, client_confirmed, status) VALUES ('SUP-2026-001', 'customer', 1, 'FAC-2026-0002', 'Solicitud de certificado bancario de retención', 'Requerimos confirmar si la factura aplica retención en la fuente.', 1, 'in_review')"
    );

    const audits = [
      ['Sofía Morales', 'admin', 'APPROVE_PROVIDER', 'provider', '1', 'Approved CiberEscudo Colombia S.A.S. after NIT & ISO 27001 board verification.'],
      ['Camila Restrepo', 'customer', 'ACCEPT_QUOTATION', 'ticket', 'TK-2026-001', 'Accepted quotation #1 ($2.150.000 COP + Urgent surcharge). Ticket created and customer address revealed.'],
      ['Andrés Vargas', 'provider', 'PROPOSE_ADDITIONAL_WORK', 'ticket', 'TK-2026-001', 'Submitted 4 additional hours ($960.000 COP) for legacy billing subdomain.'],
      ['Carlos Rueda', 'finance', 'RECORD_SETTLEMENT', 'settlement', 'SET-2026-11-Q2', 'Recorded Bancolombia ACH transfer ACH-BANCOLOMBIA-99812 for $1.020.000 COP.']
    ];
    for (const a of audits) {
      await conn.query('INSERT INTO audit_logs (actor_name, actor_role, action, entity_type, entity_id, details) VALUES (?, ?, ?, ?, ?, ?)', a);
    }

    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

async function ensureInitialized() {
  if (!initPromise) {
    initPromise = initSchemaAndSeed().catch(err => {
      initPromise = null;
      throw err;
    });
  }
  return initPromise;
}

async function runWithRetry(sql, params) {
  await ensureInitialized();
  try {
    return await getPool().query(sql, params);
  } catch (err) {
    if (err && (err.code === 'ECONNRESET' || err.code === 'PROTOCOL_CONNECTION_LOST')) {
      return await getPool().query(sql, params);
    }
    throw err;
  }
}

async function query(sql, params = []) {
  const [rows] = await runWithRetry(sql, params);
  return rows;
}

async function queryOne(sql, params = []) {
  const rows = await query(sql, params);
  return rows[0] || null;
}

async function execute(sql, params = []) {
  const [result] = await runWithRetry(sql, params);
  return result;
}

async function withTransaction(fn) {
  await ensureInitialized();
  const conn = await getPool().getConnection();
  try {
    await conn.beginTransaction();
    const res = await fn(conn);
    await conn.commit();
    return res;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

module.exports = {
  DB_NAME,
  getPool,
  ensureInitialized,
  query,
  queryOne,
  execute,
  withTransaction,
  hashPassword,
  verifyPassword
};
