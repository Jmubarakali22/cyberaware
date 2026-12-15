const state = {
  lang: 'en',
  authMode: 'login', // login | register_customer | register_provider
  user: null,
  token: localStorage.getItem('cyberaware_token') || '',
  portal: 'customer', // customer | provider | admin
  tab: 'dashboard',
  businessId: 1,
  providerId: 1,
  preselectedServiceIds: [],
  bootstrap: null,
  customerData: null,
  providerData: null,
  adminData: null
};

const T = {
  en: {
    portal_customer: 'Customer Portal',
    portal_provider: 'Provider Portal',
    portal_admin: 'Admin Portal',
    auth_login: 'Sign In',
    auth_reg_customer: 'Register Customer',
    auth_reg_provider: 'Register Provider',
    logout: 'Logout',
    dashboard: 'Customer Dashboard',
    prov_dashboard: 'Provider Dashboard',
    catalogue: 'Service Catalogue',
    requests: 'Service Requests & Quotes',
    tickets: 'Tickets & Approvals',
    invoices: 'Invoices & Payments',
    profile: 'Business Profile & Support',
    inbox: 'Request Inbox & Quotes',
    execution: 'Active Tickets & Execution',
    earnings: 'Invoices, Earnings & Payouts',
    compliance: 'Profile, Services & Compliance',
    overview: 'Overview & Exceptions',
    businesses: 'Businesses & Classification',
    providers: 'Providers & Board Review',
    rules: 'Catalogue, Pricing & Rules',
    operations: 'Disputes, Content & Alerts',
    finance: 'Finance, Settlements & Audit'
  },
  es: {
    portal_customer: 'Portal Cliente',
    portal_provider: 'Portal Proveedor',
    portal_admin: 'Portal Admin',
    auth_login: 'Iniciar Sesión',
    auth_reg_customer: 'Registro Cliente',
    auth_reg_provider: 'Registro Proveedor',
    logout: 'Cerrar Sesión',
    dashboard: 'Panel de Cliente',
    prov_dashboard: 'Panel de Proveedor',
    catalogue: 'Catálogo de Servicios',
    requests: 'Solicitudes y Cotizaciones',
    tickets: 'Tickets y Aprobaciones',
    invoices: 'Facturas y Pagos',
    profile: 'Perfil Empresarial y Soporte',
    inbox: 'Bandeja y Cotizaciones',
    execution: 'Tickets y Ejecución',
    earnings: 'Facturas, Ingresos y Pagos',
    compliance: 'Servicios, Territorio y Cumplimiento',
    overview: 'Resumen y Excepciones',
    businesses: 'Empresas y Clasificación',
    providers: 'Proveedores y Junta',
    rules: 'Catálogo, Precios y Reglas',
    operations: 'Disputas, Contenido y Alertas',
    finance: 'Finanzas, Liquidaciones y Auditoría'
  }
};

function t(key) {
  return (T[state.lang] && T[state.lang][key]) || T.en[key] || key;
}

function esc(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function cop(amount) {
  return `$${Number(amount || 0).toLocaleString('es-CO')} COP`;
}

function badgeStatus(status) {
  const s = String(status || '').toLowerCase();
  let cls = 'badge-slate';
  if (['approved', 'active', 'completed', 'paid', 'accepted', 'published', 'resolved'].includes(s)) cls = 'badge-green';
  else if (['pending_review', 'pending_payment', 'pending_approval', 'awaiting_work_approval', 'pending_completion_approval', 'awaiting_quotes', 'partially_accepted', 'deposit_paid', 'balance_due', 'in_review', 'info_requested', 'quoted'].includes(s)) cls = 'badge-amber';
  else if (['open', 'assigned', 'diagnosing', 'in_execution', 'submitted', 'deposit_pending'].includes(s)) cls = 'badge-blue';
  else if (['rejected', 'suspended', 'declined', 'disputed', 'cancelled', 'expired', 'failed'].includes(s)) cls = 'badge-red';
  return `<span class="badge ${cls}">${esc(status)}</span>`;
}

function badgeUrgency(u) {
  if (u === 'Critical') return `<span class="badge badge-red">Critical</span>`;
  if (u === 'Urgent') return `<span class="badge badge-amber">Urgent</span>`;
  return `<span class="badge badge-blue">Normal</span>`;
}

function showToast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.add('show');
  setTimeout(() => el.classList.remove('show'), 3200);
}

function openModal(html) {
  document.getElementById('modalBox').innerHTML = html;
  document.getElementById('modalBackdrop').classList.add('open');
}

function closeModal() {
  document.getElementById('modalBackdrop').classList.remove('open');
}

document.getElementById('modalBackdrop').addEventListener('click', (e) => {
  if (e.target.id === 'modalBackdrop') closeModal();
});

async function api(url, opts = {}) {
  const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
  if (state.token) headers.Authorization = `Bearer ${state.token}`;
  const res = await fetch(url, { ...opts, headers });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}

async function refreshBootstrap() {
  state.bootstrap = await api('/api/bootstrap');
}

async function loadPortalData() {
  if (!state.user) return;
  if (state.portal === 'customer') {
    state.customerData = await api(`/api/customer/overview?businessId=${state.businessId}`);
  } else if (state.portal === 'provider') {
    state.providerData = await api(`/api/provider/overview?providerId=${state.providerId}`);
  } else if (state.portal === 'admin') {
    state.adminData = await api('/api/admin/overview');
  }
}

function renderTopBar() {
  const tabsEl = document.getElementById('portalTabs');
  const sel = document.getElementById('accountSelect');
  const badge = document.getElementById('userBadge');
  const logoutBtn = document.getElementById('logoutBtn');

  if (!state.user) {
    const authTabs = [
      { id: 'login', label: t('auth_login') },
      { id: 'register_customer', label: t('auth_reg_customer') },
      { id: 'register_provider', label: t('auth_reg_provider') }
    ];
    tabsEl.innerHTML = authTabs
      .map(a => `<button class="portal-tab ${state.authMode === a.id ? 'active' : ''}" onclick="switchAuthMode('${a.id}')">${esc(a.label)}</button>`)
      .join('');
    sel.style.display = 'none';
    badge.style.display = 'none';
    logoutBtn.style.display = 'none';
    return;
  }

  const isAdmin = state.user.role === 'admin' || state.user.role === 'finance';
  if (isAdmin) {
    const portals = [
      { id: 'admin', label: t('portal_admin') },
      { id: 'customer', label: t('portal_customer') },
      { id: 'provider', label: t('portal_provider') }
    ];
    tabsEl.innerHTML = portals
      .map(p => `<button class="portal-tab ${state.portal === p.id ? 'active' : ''}" onclick="switchPortal('${p.id}')">${esc(p.label)}</button>`)
      .join('');
  } else {
    const label = state.portal === 'customer' ? t('portal_customer') : t('portal_provider');
    tabsEl.innerHTML = `<span class="portal-tab active" style="cursor:default">${esc(label)}</span>`;
  }

  badge.style.display = 'inline-block';
  badge.innerHTML = `<strong>${esc(state.user.full_name)}</strong> <span class="badge badge-teal">${esc(state.user.role)}</span>`;
  logoutBtn.style.display = 'inline-block';
  logoutBtn.textContent = t('logout');

  if (!state.bootstrap || !isAdmin) {
    sel.style.display = 'none';
    return;
  }
  if (state.portal === 'customer') {
    sel.style.display = 'inline-block';
    sel.innerHTML = state.bootstrap.businesses
      .map(b => `<option value="${b.id}" ${b.id === state.businessId ? 'selected' : ''}>${esc(b.legal_name)} [${esc(b.category)}]</option>`)
      .join('');
    sel.onchange = async (e) => {
      state.businessId = Number(e.target.value);
      await loadAndRender();
    };
  } else if (state.portal === 'provider') {
    sel.style.display = 'inline-block';
    sel.innerHTML = state.bootstrap.providers
      .map(p => `<option value="${p.id}" ${p.id === state.providerId ? 'selected' : ''}>${esc(p.legal_name)} [${esc(p.onboarding_status)}]</option>`)
      .join('');
    sel.onchange = async (e) => {
      state.providerId = Number(e.target.value);
      await loadAndRender();
    };
  } else {
    sel.style.display = 'none';
  }
}

function renderSidebar() {
  const shell = document.getElementById('appShell');
  const sidebar = document.getElementById('sidebar');
  if (!state.user) {
    shell.classList.add('no-sidebar');
    sidebar.style.display = 'none';
    return;
  }
  shell.classList.remove('no-sidebar');
  sidebar.style.display = 'flex';

  let items = [];
  if (state.portal === 'customer') {
    const d = state.customerData;
    const unread = d ? d.notifications.filter(n => !n.is_read).length : 0;
    const pendingQuotes = d ? d.requests.reduce((acc, r) => acc + r.items.filter(i => i.status === 'quoted').length, 0) : 0;
    const pendingApprovals = d ? d.tickets.filter(tk => tk.additional_work_status === 'pending_approval' || tk.status === 'pending_completion_approval').length : 0;
    const dueInvoices = d ? d.invoices.filter(i => i.balance_due > 0).length : 0;
    items = [
      { section: 'Overview' },
      { id: 'dashboard', label: t('dashboard'), badge: unread },
      { section: 'Marketplace & Services' },
      { id: 'catalogue', label: t('catalogue') },
      { id: 'requests', label: t('requests'), badge: pendingQuotes },
      { id: 'tickets', label: t('tickets'), badge: pendingApprovals },
      { section: 'Billing & Account' },
      { id: 'invoices', label: t('invoices'), badge: dueInvoices },
      { id: 'profile', label: t('profile') }
    ];
  } else if (state.portal === 'provider') {
    const d = state.providerData;
    const inboxCnt = d ? d.matchedItems.length : 0;
    const tkCnt = d ? d.tickets.filter(tk => tk.status !== 'completed').length : 0;
    items = [
      { section: 'Overview' },
      { id: 'dashboard', label: t('prov_dashboard') },
      { section: 'Requests & Delivery' },
      { id: 'inbox', label: t('inbox'), badge: inboxCnt },
      { id: 'execution', label: t('execution'), badge: tkCnt },
      { section: 'Finance & Setup' },
      { id: 'earnings', label: t('earnings') },
      { id: 'compliance', label: t('compliance') }
    ];
  } else if (state.portal === 'admin') {
    const k = state.adminData ? state.adminData.kpis : {};
    items = [
      { section: 'Governance' },
      { id: 'overview', label: t('overview') },
      { id: 'businesses', label: t('businesses'), badge: k.pendingBusinesses || 0 },
      { id: 'providers', label: t('providers'), badge: k.pendingProviders || 0 },
      { section: 'Catalogue & Operations' },
      { id: 'rules', label: t('rules') },
      { id: 'operations', label: t('operations'), badge: k.openDisputes || 0 },
      { section: 'Finance & Audit' },
      { id: 'finance', label: t('finance') }
    ];
  }

  sidebar.innerHTML = items.map(it => {
    if (it.section) return `<div class="sidebar-section">${esc(it.section)}</div>`;
    return `<button class="nav-item ${state.tab === it.id ? 'active' : ''}" onclick="switchTab('${it.id}')">
      <span>${esc(it.label)}</span>
      ${it.badge ? `<span class="nav-badge">${it.badge}</span>` : ''}
    </button>`;
  }).join('');
}

window.switchPortal = async (portal) => {
  state.portal = portal;
  if (portal === 'customer' || portal === 'provider') state.tab = 'dashboard';
  if (portal === 'admin') state.tab = 'overview';
  await loadAndRender();
};

window.switchTab = (tab) => {
  state.tab = tab;
  renderSidebar();
  renderMain();
};

document.querySelectorAll('.lang-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    state.lang = btn.dataset.lang;
    document.querySelectorAll('.lang-btn').forEach(b => b.classList.toggle('active', b.dataset.lang === state.lang));
    renderTopBar();
    renderSidebar();
    renderMain();
  });
});

async function loadAndRender() {
  await refreshBootstrap();
  await loadPortalData();
  renderTopBar();
  renderSidebar();
  renderMain();
}

function renderMain() {
  const el = document.getElementById('mainContent');
  if (!state.user) {
    el.innerHTML = renderAuthPage();
    return;
  }
  if (state.portal === 'customer') el.innerHTML = renderCustomerPortal();
  else if (state.portal === 'provider') el.innerHTML = renderProviderPortal();
  else if (state.portal === 'admin') el.innerHTML = renderAdminPortal();
}

// ============================================================================
// 0. AUTHENTICATION PAGES (LOGIN & REGISTER FOR CUSTOMER / PROVIDER)
// ============================================================================
window.switchAuthMode = (mode) => {
  state.authMode = mode;
  renderTopBar();
  renderMain();
};

function renderAuthPage() {
  const es = state.lang === 'es';
  const territories = state.bootstrap ? state.bootstrap.territories : [];

  let body = '';
  if (state.authMode === 'login') {
    body = `
      <form onsubmit="handleLogin(event)">
        <div class="form-grid">
          <div class="form-group">
            <label>${es ? 'Correo electrónico' : 'Email Address'}</label>
            <input type="email" id="loginEmail" required placeholder="camila@cafeandino.co" />
          </div>
          <div class="form-group">
            <label>${es ? 'Contraseña' : 'Password'}</label>
            <input type="password" id="loginPassword" required placeholder="••••••••" />
          </div>
          <div class="form-group">
            <label>${es ? 'Portal / Rol (Opcional)' : 'Portal / Role'}</label>
            <select id="loginRole">
              <option value="any">${es ? 'Detectar automáticamente' : 'Auto-detect from account'}</option>
              <option value="customer">${es ? 'Cliente (Empresa)' : 'Customer (Business)'}</option>
              <option value="provider">${es ? 'Proveedor (Ciberseguridad)' : 'Provider (Cybersecurity)'}</option>
              <option value="admin">${es ? 'Administrador de Plataforma' : 'Platform Admin'}</option>
            </select>
          </div>
        </div>
        <div id="authError" class="alert alert-warn" style="display:none"></div>
        <div class="flex-row" style="margin-top:8px">
          <button type="submit" class="btn btn-primary">${es ? 'Ingresar al Portal' : 'Sign In to Portal'}</button>
          <button type="button" class="btn btn-outline" onclick="switchAuthMode('register_customer')">${es ? 'Crear cuenta Cliente' : 'New Customer? Register'}</button>
          <button type="button" class="btn btn-outline" onclick="switchAuthMode('register_provider')">${es ? 'Crear cuenta Proveedor' : 'New Provider? Register'}</button>
        </div>
      </form>

      <div class="demo-box">
        <strong style="font-size:12.5px">${es ? 'Cuentas demo rápidas (Contraseña:' : 'Quick Demo Accounts (Password:'} <code>demo1234</code>):</strong>
        <div class="demo-grid">
          <button type="button" class="btn btn-sm btn-outline" onclick="demoLogin('camila@cafeandino.co', 'customer')">Customer: Café Andino (Medium)</button>
          <button type="button" class="btn btn-sm btn-outline" onclick="demoLogin('mateo@paisadigital.co', 'customer')">Customer: Paisa Digital (Micro)</button>
          <button type="button" class="btn btn-sm btn-outline" onclick="demoLogin('af.vargas@ciberescudo.co', 'provider')">Provider: CiberEscudo Colombia</button>
          <button type="button" class="btn btn-sm btn-outline" onclick="demoLogin('lmendoza@andessecops.co', 'provider')">Provider: Andes SecOps</button>
          <button type="button" class="btn btn-sm btn-outline" onclick="demoLogin('admin@cyberaware.co', 'admin')">Admin: Sofía Morales</button>
        </div>
      </div>
    `;
  } else if (state.authMode === 'register_customer') {
    body = `
      <form onsubmit="handleRegisterCustomer(event)">
        <h3 style="margin:0 0 10px">${es ? 'Registro de Empresa Cliente' : 'Customer Business Registration'}</h3>
        <div class="form-grid">
          <div class="form-group"><label>${es ? 'Razón Social' : 'Legal Business Name'}</label><input id="rcName" required placeholder="TechNova Colombia S.A.S." /></div>
          <div class="form-group"><label>NIT</label><input id="rcNit" required placeholder="901.555.123-4" /></div>
          <div class="form-group"><label>${es ? 'Contacto Principal' : 'Primary Contact'}</label><input id="rcContact" required placeholder="Laura Jiménez" /></div>
          <div class="form-group"><label>${es ? 'Correo Electrónico' : 'Email'}</label><input id="rcEmail" type="email" required placeholder="laura@technova.co" /></div>
          <div class="form-group"><label>${es ? 'Contraseña (mín. 6 caracteres)' : 'Password (min 6 chars)'}</label><input id="rcPassword" type="password" minlength="6" required placeholder="••••••••" /></div>
          <div class="form-group"><label>${es ? 'Teléfono' : 'Phone'}</label><input id="rcPhone" required placeholder="+57 312 000 1122" /></div>
          <div class="form-group"><label>${es ? 'Territorio / Ciudad' : 'Territory / City'}</label>
            <select id="rcTerritory">${territories.map(tr => `<option value="${tr.id}">${esc(tr.name)} (${esc(tr.department)})</option>`).join('')}</select>
          </div>
          <div class="form-group"><label>${es ? 'Dirección Sede Principal' : 'Primary Address'}</label><input id="rcAddress" required placeholder="Cra 7 # 71-21, Bogotá" /></div>
        </div>

        <h4 style="margin:12px 0 8px">${es ? 'Cuestionario de Clasificación' : 'Business Classification Questionnaire'}</h4>
        <div class="form-grid">
          <div class="form-group"><label>${es ? 'Número de Empleados' : 'Number of Employees'}</label><input id="rcEmployees" type="number" min="1" required value="35" oninput="updateRegPreview()" /></div>
          <div class="form-group"><label>${es ? 'Equipos / Endpoints' : 'Endpoints / Devices'}</label><input id="rcEndpoints" type="number" min="1" required value="40" /></div>
        </div>
        <div class="checkbox-grid" style="margin-bottom:12px">
          <label class="checkbox-card"><input type="checkbox" id="rcPii" checked /><span>${es ? 'Maneja datos personales (Ley 1581)' : 'Handles personal data (Ley 1581)'}</span></label>
          <label class="checkbox-card"><input type="checkbox" id="rcCloud" checked /><span>${es ? 'Usa cargas en la nube (M365 / AWS)' : 'Uses cloud workloads (M365 / AWS)'}</span></label>
        </div>
        <div class="alert alert-info" id="rcClassPreview">Estimated Category: <strong>Medium</strong> ($1.450.000 COP/year)</div>
        <div id="authError" class="alert alert-warn" style="display:none"></div>
        <button type="submit" class="btn btn-primary">${es ? 'Registrar Empresa e Ingresar' : 'Register Business & Sign In'}</button>
      </form>
    `;
  } else {
    body = `
      <form onsubmit="handleRegisterProvider(event)">
        <h3 style="margin:0 0 10px">${es ? 'Registro de Proveedor de Ciberseguridad' : 'Service Provider Registration'}</h3>
        <div class="form-grid">
          <div class="form-group"><label>${es ? 'Razón Social del Proveedor' : 'Provider Legal Name'}</label><input id="rpName" required placeholder="Seguridad Digital Andina S.A.S." /></div>
          <div class="form-group"><label>${es ? 'Número NIT (RUT)' : 'NIT Number'}</label><input id="rpNit" required placeholder="901.778.440-1" /></div>
          <div class="form-group"><label>${es ? 'Contacto Principal' : 'Primary Contact'}</label><input id="rpContact" required placeholder="Carlos Ramírez" /></div>
          <div class="form-group"><label>${es ? 'Correo Corporativo' : 'Corporate Email'}</label><input id="rpEmail" type="email" required placeholder="c.ramirez@seguridadandina.co" /></div>
          <div class="form-group"><label>${es ? 'Contraseña (mín. 6 caracteres)' : 'Password (min 6 chars)'}</label><input id="rpPassword" type="password" minlength="6" required placeholder="••••••••" /></div>
          <div class="form-group"><label>${es ? 'Teléfono' : 'Phone'}</label><input id="rpPhone" required placeholder="+57 314 555 8899" /></div>
          <div class="form-group"><label>${es ? 'Territorio de Cobertura Inicial' : 'Initial Coverage Territory'}</label>
            <select id="rpTerritory">${territories.map(tr => `<option value="${tr.id}">${esc(tr.name)} (${esc(tr.department)})</option>`).join('')}</select>
          </div>
        </div>
        <div class="form-group"><label>${es ? 'Resumen de Capacidades' : 'Capabilities & Company Summary'}</label><textarea id="rpSummary" required placeholder="SOC, Pentesting, Cloud Hardening, ISO 27001..."></textarea></div>

        <h4 style="margin:12px 0 8px">${es ? 'Carga de Documentos Legales y NIT' : 'Legal Registration & NIT Document Upload'}</h4>
        <div class="form-grid">
          <div class="form-group">
            <label>${es ? 'Documento de Registro Legal (Cámara de Comercio) *' : 'Legal Registration Document (Cámara de Comercio) *'}</label>
            <input id="rpLegalDoc" type="file" accept=".pdf,.png,.jpg,.jpeg,.doc,.docx" required />
            <span class="muted">${es ? 'PDF, imagen o Word (máx. 5 MB)' : 'PDF, image or Word (max 5 MB)'}</span>
          </div>
          <div class="form-group">
            <label>${es ? 'Certificado RUT / Documento NIT (Opcional)' : 'NIT / RUT Document (Optional)'}</label>
            <input id="rpNitDoc" type="file" accept=".pdf,.png,.jpg,.jpeg,.doc,.docx" />
            <span class="muted">${es ? 'Soporte oficial del número NIT' : 'Official NIT verification copy'}</span>
          </div>
          <div class="form-group">
            <label>${es ? 'Certificado ISO / Cumplimiento (Opcional)' : 'Compliance / ISO Certificate (Optional)'}</label>
            <input id="rpCompDoc" type="file" accept=".pdf,.png,.jpg,.jpeg,.doc,.docx" />
          </div>
        </div>

        <h4 style="margin:10px 0 8px">${es ? 'Declaración Inicial de Cumplimiento' : 'Initial Compliance Declarations'}</h4>
        <div class="checkbox-grid" style="margin-bottom:14px">
          <label class="checkbox-card"><input type="checkbox" id="rpChamber" checked /><span>${es ? 'Cámara de Comercio vigente' : 'Valid Chamber of Commerce'}</span></label>
          <label class="checkbox-card"><input type="checkbox" id="rpRut" checked /><span>${es ? 'RUT / NIT verificado' : 'RUT / NIT verified'}</span></label>
          <label class="checkbox-card"><input type="checkbox" id="rpIso" /><span>${es ? 'Certificación ISO 27001 / CSIRT' : 'ISO 27001 / CSIRT Certified'}</span></label>
          <label class="checkbox-card"><input type="checkbox" id="rpIns" /><span>${es ? 'Póliza de responsabilidad civil' : 'Civil Liability Insurance'}</span></label>
        </div>
        <div id="authError" class="alert alert-warn" style="display:none"></div>
        <button type="submit" class="btn btn-primary">${es ? 'Enviar Solicitud de Proveedor e Ingresar' : 'Register Provider & Sign In'}</button>
      </form>
    `;
  }

  return `
    <div class="auth-wrapper">
      <div class="auth-card">
        <div class="auth-hero">
          <h1>CYBERAWARE Colombia</h1>
          <p>${es ? 'Plataforma de concientización en ciberseguridad y marketplace de proveedores verificados.' : 'Cybersecurity awareness & vetted service provider marketplace for Colombian businesses.'}</p>
        </div>
        <div class="auth-tabs">
          <button class="auth-tab ${state.authMode === 'login' ? 'active' : ''}" onclick="switchAuthMode('login')">${esc(t('auth_login'))}</button>
          <button class="auth-tab ${state.authMode === 'register_customer' ? 'active' : ''}" onclick="switchAuthMode('register_customer')">${esc(t('auth_reg_customer'))}</button>
          <button class="auth-tab ${state.authMode === 'register_provider' ? 'active' : ''}" onclick="switchAuthMode('register_provider')">${esc(t('auth_reg_provider'))}</button>
        </div>
        <div class="auth-body">${body}</div>
      </div>
    </div>
  `;
}

window.updateRegPreview = () => {
  const emp = Number(document.getElementById('rcEmployees')?.value || 0);
  const el = document.getElementById('rcClassPreview');
  if (!el) return;
  if (emp > 200) el.innerHTML = 'Estimated Category: <strong>Enterprise</strong> ($3.600.000 COP/year • Admin review required)';
  else if (emp > 10) el.innerHTML = 'Estimated Category: <strong>Medium</strong> ($1.450.000 COP/year • Auto-approved)';
  else el.innerHTML = 'Estimated Category: <strong>Micro</strong> ($480.000 COP/year • Auto-approved)';
};

function applyAuthenticatedSession(user, token) {
  state.user = user;
  state.token = token;
  localStorage.setItem('cyberaware_token', token);
  if (user.role === 'customer') {
    state.portal = 'customer';
    state.tab = 'dashboard';
    state.businessId = user.entity_id || 1;
  } else if (user.role === 'provider' || user.role === 'provider_staff') {
    state.portal = 'provider';
    state.tab = 'dashboard';
    state.providerId = user.entity_id || 1;
  } else {
    state.portal = 'admin';
    state.tab = 'overview';
  }
}

window.handleLogin = async (e) => {
  e.preventDefault();
  const errBox = document.getElementById('authError');
  try {
    const res = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        email: document.getElementById('loginEmail').value,
        password: document.getElementById('loginPassword').value,
        expected_role: document.getElementById('loginRole').value
      })
    });
    applyAuthenticatedSession(res.user, res.token);
    showToast(`Welcome, ${res.user.full_name}`);
    await loadAndRender();
  } catch (err) {
    errBox.textContent = err.message;
    errBox.style.display = 'block';
  }
};

window.demoLogin = async (email, expectedRole) => {
  document.getElementById('loginEmail').value = email;
  document.getElementById('loginPassword').value = 'demo1234';
  document.getElementById('loginRole').value = expectedRole;
  const res = await api('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password: 'demo1234', expected_role: expectedRole })
  });
  applyAuthenticatedSession(res.user, res.token);
  showToast(`Signed in as ${res.user.full_name}`);
  await loadAndRender();
};

window.handleRegisterCustomer = async (e) => {
  e.preventDefault();
  const errBox = document.getElementById('authError');
  try {
    const res = await api('/api/auth/register/customer', {
      method: 'POST',
      body: JSON.stringify({
        legal_name: document.getElementById('rcName').value,
        nit: document.getElementById('rcNit').value,
        primary_contact: document.getElementById('rcContact').value,
        email: document.getElementById('rcEmail').value,
        password: document.getElementById('rcPassword').value,
        phone: document.getElementById('rcPhone').value,
        territory_id: Number(document.getElementById('rcTerritory').value),
        address: document.getElementById('rcAddress').value,
        employees: Number(document.getElementById('rcEmployees').value),
        endpoints: Number(document.getElementById('rcEndpoints').value),
        handles_pii: document.getElementById('rcPii').checked,
        cloud_workloads: document.getElementById('rcCloud').checked
      })
    });
    applyAuthenticatedSession(res.user, res.token);
    showToast(`Registered! Classified as ${res.category} (${res.onboardingStatus})`);
    await loadAndRender();
  } catch (err) {
    errBox.textContent = err.message;
    errBox.style.display = 'block';
  }
};

function readFilePayload(inputId, docType) {
  return new Promise((resolve, reject) => {
    const input = document.getElementById(inputId);
    const file = input && input.files && input.files[0];
    if (!file) return resolve(null);
    if (file.size > 5 * 1024 * 1024) {
      return reject(new Error(`${file.name} exceeds 5 MB limit`));
    }
    const reader = new FileReader();
    reader.onload = () => resolve({
      doc_type: docType,
      file_name: file.name,
      mime_type: file.type || 'application/octet-stream',
      content_base64: reader.result
    });
    reader.onerror = () => reject(new Error(`Failed to read ${file.name}`));
    reader.readAsDataURL(file);
  });
}

window.handleRegisterProvider = async (e) => {
  e.preventDefault();
  const errBox = document.getElementById('authError');
  errBox.style.display = 'none';
  try {
    const docs = (await Promise.all([
      readFilePayload('rpLegalDoc', 'legal_registration'),
      readFilePayload('rpNitDoc', 'nit_rut'),
      readFilePayload('rpCompDoc', 'compliance_cert')
    ])).filter(Boolean);

    if (!docs.some(d => d.doc_type === 'legal_registration')) {
      throw new Error('Please upload your Legal Registration document.');
    }

    const res = await api('/api/auth/register/provider', {
      method: 'POST',
      body: JSON.stringify({
        legal_name: document.getElementById('rpName').value,
        nit: document.getElementById('rpNit').value,
        primary_contact: document.getElementById('rpContact').value,
        email: document.getElementById('rpEmail').value,
        password: document.getElementById('rpPassword').value,
        phone: document.getElementById('rpPhone').value,
        territory_id: Number(document.getElementById('rpTerritory').value),
        summary: document.getElementById('rpSummary').value,
        chamber_commerce: document.getElementById('rpChamber').checked,
        rut_nit: document.getElementById('rpRut').checked,
        iso_cert: document.getElementById('rpIso').checked,
        insurance_policy: document.getElementById('rpIns').checked,
        documents: docs
      })
    });
    applyAuthenticatedSession(res.user, res.token);
    showToast('Provider registered with legal documents! Pending board review.');
    await loadAndRender();
  } catch (err) {
    errBox.textContent = err.message;
    errBox.style.display = 'block';
  }
};

window.logout = () => {
  state.user = null;
  state.token = '';
  state.authMode = 'login';
  localStorage.removeItem('cyberaware_token');
  renderTopBar();
  renderSidebar();
  renderMain();
  showToast('Signed out');
};

// ============================================================================
// 1. CUSTOMER PORTAL (C01 - C18)
// ============================================================================
function renderCustomerPortal() {
  const d = state.customerData;
  if (!d) return '<div class="card">Loading...</div>';
  const biz = d.business;
  const es = state.lang === 'es';

  if (state.tab === 'dashboard') {
    const activeBanner = d.banners[0];
    const quotesWaiting = d.requests.reduce((sum, r) => sum + r.items.filter(i => i.status === 'quoted').length, 0);
    const openTickets = d.tickets.filter(tk => tk.status !== 'completed' && tk.status !== 'cancelled').length;
    const balanceDue = d.invoices.reduce((sum, i) => sum + i.balance_due, 0);

    return `
      <div class="page-header">
        <div>
          <h1 class="page-title">${esc(biz.legal_name)}</h1>
          <p class="page-subtitle">NIT: ${esc(biz.nit)} • ${esc(biz.territory_name)} • ${es ? 'Categoría' : 'Category'}: <strong>${esc(biz.category)}</strong></p>
        </div>
        <div class="flex-row">
          ${badgeStatus(biz.onboarding_status)}
          ${badgeStatus('Membership: ' + biz.membership_status)}
          <button class="btn btn-primary" onclick="switchTab('requests')">+ ${es ? 'Nueva Solicitud' : 'New Service Request'}</button>
        </div>
      </div>

      ${biz.membership_status !== 'active' ? `
        <div class="alert alert-warn">
          <strong>${es ? 'Membresía Anual Pendiente:' : 'Annual Membership Pending:'}</strong>
          ${cop(biz.membership_fee)} —
          <button class="btn btn-sm btn-warning" onclick="openMembershipPayModal('customer', ${biz.id}, ${biz.membership_fee})">${es ? 'Pagar Membresía Ahora' : 'Pay Membership Now'}</button>
        </div>` : ''}

      ${activeBanner ? `
        <div class="banner-strip">
          <div>
            <h3>${esc(es ? activeBanner.title_es : activeBanner.title_en)}</h3>
            <p>${esc(es ? activeBanner.subtitle_es : activeBanner.subtitle_en)}</p>
          </div>
          <button class="btn btn-outline" onclick="switchTab('catalogue')">${es ? 'Ver Catálogo' : 'Explore Catalogue'}</button>
        </div>` : ''}

      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-label">${es ? 'Categoría & Membresía' : 'Category & Membership'}</div>
          <div class="kpi-value">${esc(biz.category)}</div>
          <div class="kpi-meta">${es ? 'Renovación' : 'Renewal'}: ${esc(biz.membership_renewal_date || 'Pending')}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">${es ? 'Cotizaciones por Revisar' : 'Quotes Awaiting Decision'}</div>
          <div class="kpi-value">${quotesWaiting}</div>
          <div class="kpi-meta">${d.requests.length} ${es ? 'solicitudes totales' : 'total requests'}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">${es ? 'Tickets Activos' : 'Open Tickets'}</div>
          <div class="kpi-value">${openTickets}</div>
          <div class="kpi-meta">${d.tickets.filter(t => t.additional_work_status === 'pending_approval').length} ${es ? 'aprobación pendiente' : 'awaiting work approval'}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">${es ? 'Saldo Pendiente' : 'Outstanding Balance'}</div>
          <div class="kpi-value">${cop(balanceDue)}</div>
          <div class="kpi-meta">${d.invoices.length} ${es ? 'facturas emitidas' : 'invoices issued'}</div>
        </div>
      </div>

      <div class="grid-2">
        <div class="card">
          <div class="card-header">
            <h3 class="card-title">${es ? 'Notificaciones Recientes' : 'Recent Notifications'}</h3>
            <button class="btn btn-sm btn-outline" onclick="markNotificationsRead('customer', ${biz.id})">${es ? 'Marcar leídas' : 'Mark all read'}</button>
          </div>
          ${d.notifications.length ? d.notifications.slice(0, 5).map(n => `
            <div style="padding:9px 0; border-bottom:1px solid var(--slate-200); opacity:${n.is_read ? 0.65 : 1}">
              <div class="flex-row" style="justify-content:space-between">
                <strong>${esc(es ? n.title_es : n.title_en)}</strong>
                <span class="badge ${n.channel === 'push' ? 'badge-teal' : 'badge-slate'}">${esc(n.channel)}</span>
              </div>
              <div class="muted">${esc(es ? n.message_es : n.message_en)}</div>
            </div>`).join('') : '<div class="muted">No notifications</div>'}
        </div>

        <div class="card">
          <div class="card-header">
            <h3 class="card-title">${es ? 'Tickets y Recordatorios de Pago' : 'Open Tickets & Payment Reminders'}</h3>
            <button class="btn btn-sm btn-outline" onclick="switchTab('invoices')">${es ? 'Ver Facturas' : 'View Invoices'}</button>
          </div>
          ${d.tickets.length ? d.tickets.slice(0, 3).map(tk => `
            <div style="padding:9px 0; border-bottom:1px solid var(--slate-200)">
              <div class="flex-row" style="justify-content:space-between">
                <strong><span class="mono">${esc(tk.code)}</span> • ${esc(es ? tk.service_name_es : tk.service_name_en)}</strong>
                ${badgeStatus(tk.status)}
              </div>
              <div class="muted">${esc(tk.provider_name)} • ${cop(tk.agreed_price)}</div>
            </div>`).join('') : '<div class="muted">No active tickets yet.</div>'}
          ${d.invoices.filter(i => i.balance_due > 0).map(i => `
            <div style="padding:9px 0; border-bottom:1px solid var(--slate-200)">
              <div class="flex-row" style="justify-content:space-between">
                <strong>${esc(i.invoice_number)} — ${cop(i.balance_due)} ${es ? 'pendiente' : 'due'}</strong>
                ${badgeStatus(i.status)}
              </div>
            </div>`).join('')}
        </div>
      </div>
    `;
  }

  if (state.tab === 'catalogue') {
    const selectedCount = state.preselectedServiceIds.length;
    return `
      <div class="page-header">
        <div>
          <h1 class="page-title">${es ? 'Catálogo de servicios' : 'Service catalogue'}</h1>
          <p class="page-subtitle">${es ? 'Elija uno o más servicios. Las tarifas publicadas se muestran antes de solicitar.' : 'Choose one or more services. Published prices are shown before you request.'}</p>
        </div>
        <button class="btn btn-teal" onclick="startRequestFromCatalogue()">
          ${es ? 'Solicitar seleccionados' : 'Request selected'}${selectedCount ? ` (${selectedCount})` : ''}
        </button>
      </div>

      <div class="catalogue-grid">
        ${d.catalogue.map(s => {
          const isSel = state.preselectedServiceIds.includes(s.id);
          return `
            <div class="service-card ${isSel ? 'selected' : ''}" onclick="toggleCatalogueCard(${s.id})">
              <div>
                <div class="service-card-top">
                  <div class="service-icon-box">${serviceIconSvg(s.code)}</div>
                  <input type="checkbox" class="service-card-check" ${isSel ? 'checked' : ''} onclick="event.stopPropagation(); toggleCatalogueCard(${s.id})" />
                </div>
                <h3 class="service-card-title">${esc(es ? s.name_es : s.name_en)}</h3>
                <p class="service-card-desc">${esc(es ? s.description_es : s.description_en)}</p>
              </div>
              <div class="service-card-price">
                ${es ? 'Desde' : 'Fixed from'} $${Number(s.fixed_diagnostic_fee).toLocaleString('es-CO')} • $${Number(s.base_hourly_rate).toLocaleString('es-CO')}/${es ? 'hora' : 'hour'}
              </div>
            </div>`;
        }).join('')}
      </div>
    `;
  }

  if (state.tab === 'requests') {
    return `
      <div class="page-header">
        <div>
          <h1 class="page-title">${es ? 'Solicitudes Multi-Servicio y Cotizaciones' : 'Multi-Service Requests & Provider Quotations'}</h1>
          <p class="page-subtitle">${es ? 'Seleccione una o más categorías; cada categoría recibe cotizaciones independientes.' : 'Select one or more high-level categories; each category routes to eligible providers for independent quotes.'}</p>
        </div>
      </div>

      <div class="card">
        <div class="card-header"><h3 class="card-title">${es ? 'Crear Nueva Solicitud de Servicio' : 'Create New Service Request'}</h3></div>
        <form onsubmit="submitServiceRequest(event)">
          <div class="form-grid">
            <div class="form-group">
              <label>${es ? 'Título del requerimiento' : 'Request Title'}</label>
              <input type="text" id="reqTitle" required placeholder="Ej: Auditoría Firewall y M365" />
            </div>
            <div class="form-group">
              <label>${es ? 'Sede / Ubicación' : 'Service Location'}</label>
              <select id="reqLocation">
                ${d.locations.map(l => `<option value="${l.id}">${esc(l.label)} (${esc(l.territory_name)})</option>`).join('')}
              </select>
            </div>
            <div class="form-group">
              <label>${es ? 'Urgencia (aplica recargo)' : 'Urgency (surcharge rules apply)'}</label>
              <select id="reqUrgency">
                <option value="Normal">Normal (0% surcharge • 48h SLA)</option>
                <option value="Urgent">Urgent (+25% surcharge • 12h SLA)</option>
                <option value="Critical">Critical (+50% surcharge • 4h SLA)</option>
              </select>
            </div>
            <div class="form-group">
              <label>${es ? 'Horario preferido' : 'Preferred Timing'}</label>
              <input type="text" id="reqTiming" value="Esta semana / Horario oficina" />
            </div>
          </div>
          <div class="form-group">
            <label>${es ? 'Descripción del problema' : 'Issue Description'}</label>
            <textarea id="reqDesc" required placeholder="Describe symptoms, scope, number of endpoints or cloud environment..."></textarea>
          </div>
          <div class="form-group">
            <label>${es ? 'Categorías de servicio (seleccione 1 o más)' : 'High-Level Service Categories (select 1 or more)'}</label>
            <div class="checkbox-grid">
              ${d.catalogue.map(s => `
                <label class="checkbox-card">
                  <input type="checkbox" name="reqCategories" value="${s.id}" ${state.preselectedServiceIds.includes(s.id) ? 'checked' : ''} />
                  <div>
                    <strong>${esc(es ? s.name_es : s.name_en)}</strong>
                    <div class="muted">${cop(s.base_hourly_rate)}/h • Est. ${s.estimated_hours}h</div>
                  </div>
                </label>`).join('')}
            </div>
          </div>
          <button type="submit" class="btn btn-primary">${es ? 'Enviar Solicitud y Emparejar Proveedores' : 'Submit Request & Match Providers'}</button>
        </form>
      </div>

      ${d.requests.map(r => `
        <div class="card">
          <div class="card-header">
            <div>
              <span class="mono">${esc(r.code)}</span> • <strong>${esc(r.title)}</strong>
              <div class="muted">${esc(r.location_label)} (${esc(r.territory_name)}) • ${esc(r.preferred_timing)}</div>
            </div>
            <div class="flex-row">
              ${badgeUrgency(r.urgency)}
              ${badgeStatus(r.status)}
              ${r.status === 'open' ? `<button class="btn btn-sm btn-outline" onclick="cancelCustomerRequest(${r.id})">Cancel Request</button>` : ''}
            </div>
          </div>
          <p style="font-size:13px; margin-top:0">${esc(r.description)}</p>
          ${r.items.map(it => `
            <div style="border:1px solid var(--slate-200); border-radius:8px; padding:12px; margin-top:10px; background:var(--slate-50)">
              <div class="flex-row" style="justify-content:space-between; margin-bottom:8px">
                <strong>${esc(it.service_code)} — ${esc(es ? it.name_es : it.name_en)}</strong>
                ${badgeStatus(it.status)}
              </div>
              ${it.quotations.length ? `
                <div class="table-wrap">
                  <table>
                    <thead>
                      <tr><th>Provider</th><th>Rating</th><th>Proposed Price</th><th>Hours</th><th>Availability</th><th>Notes</th><th>Status</th><th>Action</th></tr>
                    </thead>
                    <tbody>
                      ${it.quotations.map(q => `
                        <tr>
                          <td><strong>${esc(q.provider_name)}</strong></td>
                          <td>★ ${q.rating_avg} (${q.completed_jobs})</td>
                          <td><strong>${cop(q.proposed_price)}</strong></td>
                          <td>${q.estimated_hours}h</td>
                          <td>${esc(q.availability_note)}</td>
                          <td class="muted">${esc(q.notes)}</td>
                          <td>${badgeStatus(q.status)}</td>
                          <td>
                            ${q.status === 'submitted' ? `
                              <div class="flex-row">
                                <button class="btn btn-sm btn-success" onclick="decideQuotation(${q.id}, 'accept')">Accept & Create Ticket</button>
                                <button class="btn btn-sm btn-outline" onclick="decideQuotation(${q.id}, 'decline')">Decline</button>
                              </div>` : '—'}
                          </td>
                        </tr>`).join('')}
                    </tbody>
                  </table>
                </div>` : `<div class="muted">${es ? 'Esperando cotizaciones de proveedores emparejados...' : 'Awaiting quotations from matched providers...'}</div>`}
            </div>`).join('')}
        </div>`).join('')}
    `;
  }

  if (state.tab === 'tickets') {
    return `
      <div class="page-header">
        <div>
          <h1 class="page-title">${es ? 'Tickets, Aprobaciones de Alcance y Cierre' : 'Tickets, Scope Approvals & Completion'}</h1>
          <p class="page-subtitle">${es ? 'Apruebe horas adicionales propuestas, revise entregables y califique al proveedor.' : 'Approve proposed additional work, review deliverables, approve completion or raise disputes, and rate providers.'}</p>
        </div>
      </div>

      ${d.tickets.length ? d.tickets.map(tk => {
        const tasks = JSON.parse(tk.proposed_tasks_json || '[]');
        const history = JSON.parse(tk.additional_work_history_json || '[]');
        const deliverables = JSON.parse(tk.deliverables_json || '[]');
        return `
          <div class="card">
            <div class="card-header">
              <div>
                <span class="mono">${esc(tk.code)}</span> • <strong>${esc(es ? tk.service_name_es : tk.service_name_en)}</strong>
                <div class="muted">Provider: <strong>${esc(tk.provider_name)}</strong> • ${esc(tk.location_label)}</div>
              </div>
              <div class="flex-row">
                ${badgeUrgency(tk.urgency)}
                ${badgeStatus(tk.status)}
              </div>
            </div>

            <div class="kpi-grid" style="margin-bottom:12px">
              <div class="kpi-card"><div class="kpi-label">Agreed Price</div><div class="kpi-value" style="font-size:17px">${cop(tk.agreed_price)}</div></div>
              <div class="kpi-card"><div class="kpi-label">Urgency Surcharge</div><div class="kpi-value" style="font-size:17px">${cop(tk.urgency_surcharge)}</div></div>
              <div class="kpi-card"><div class="kpi-label">Actual Hours</div><div class="kpi-value" style="font-size:17px">${tk.actual_hours}h</div></div>
              <div class="kpi-card"><div class="kpi-label">Additional Work</div><div class="kpi-value" style="font-size:17px">${cop(tk.additional_cost)}</div><div class="kpi-meta">${badgeStatus(tk.additional_work_status)}</div></div>
            </div>

            ${tk.diagnosis_notes ? `<div class="alert alert-info"><strong>Diagnosis:</strong> ${esc(tk.diagnosis_notes)}</div>` : ''}

            ${tasks.length ? `
              <div style="margin-bottom:12px">
                <strong>Proposed Additional Scope (+${tk.additional_hours}h / ${cop(tk.additional_cost)}):</strong>
                <ul>${tasks.map(t => `<li>${esc(t.task)} — ${t.hours}h (${cop(t.cost)})</li>`).join('')}</ul>
                ${tk.additional_work_status === 'pending_approval' ? `
                  <div class="flex-row">
                    <button class="btn btn-sm btn-success" onclick="decideAdditionalWork(${tk.id}, 'approve')">Approve Additional Work (+${cop(tk.additional_cost)})</button>
                    <button class="btn btn-sm btn-danger" onclick="decideAdditionalWork(${tk.id}, 'reject')">Reject Additional Work</button>
                  </div>` : ''}
                ${history.length ? `<div class="muted" style="margin-top:6px">History: ${history.map(h => `${esc(h.action)} (${esc(h.note)})`).join(' → ')}</div>` : ''}
              </div>` : ''}

            ${tk.execution_notes ? `<p style="font-size:13px"><strong>Execution Notes:</strong> ${esc(tk.execution_notes)}</p>` : ''}

            ${tk.status === 'pending_completion_approval' || tk.completion_notes ? `
              <div class="alert alert-success">
                <strong>Completion Submission:</strong> ${esc(tk.completion_notes)}
                ${deliverables.length ? `<div>Deliverables: ${deliverables.map(f => `<span class="badge badge-blue">${esc(f)}</span>`).join(' ')}</div>` : ''}
                ${tk.status === 'pending_completion_approval' ? `
                  <div class="flex-row" style="margin-top:10px">
                    <button class="btn btn-sm btn-success" onclick="decideCompletion(${tk.id}, 'approve')">Approve Service Completion</button>
                    <button class="btn btn-sm btn-danger" onclick="raiseTicketDispute(${tk.id})">Raise Dispute / Issue</button>
                  </div>` : ''}
              </div>` : ''}

            ${tk.status === 'completed' ? `
              <div style="border-top:1px solid var(--slate-200); padding-top:10px; margin-top:8px">
                ${tk.rating ? `
                  <div><strong>Your Rating:</strong> ${'★'.repeat(tk.rating.score)}${'☆'.repeat(5 - tk.rating.score)} — <span class="muted">${esc(tk.rating.comment)}</span></div>
                ` : `
                  <form class="flex-row" onsubmit="submitRating(event, ${tk.id})">
                    <strong>Rate Provider:</strong>
                    <select id="rateScore_${tk.id}" style="width:110px">
                      <option value="5">5 ★</option><option value="4">4 ★</option><option value="3">3 ★</option><option value="2">2 ★</option><option value="1">1 ★</option>
                    </select>
                    <input type="text" id="rateComment_${tk.id}" placeholder="Optional feedback..." style="max-width:300px" />
                    <button type="submit" class="btn btn-sm btn-primary">Submit Rating</button>
                  </form>
                `}
              </div>` : ''}
          </div>`;
      }).join('') : '<div class="card muted">No tickets yet. Accept a provider quotation to create your first ticket.</div>'}
    `;
  }

  if (state.tab === 'invoices') {
    return `
      <div class="page-header">
        <div>
          <h1 class="page-title">${es ? 'Facturas, Impuestos (IVA 19%) y Pagos Colombia' : 'Invoices, Colombian Tax (IVA 19%) & Payments'}</h1>
          <p class="page-subtitle">${es ? 'Desglose completo de servicio, trabajo adicional, urgencia, depósito pagado y saldo.' : 'Itemized charges, approved additional work, urgency fee, IVA 19%, deposit paid and remaining balance.'}</p>
        </div>
      </div>

      <div class="card">
        <div class="card-header"><h3 class="card-title">Invoices</h3></div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr><th>Invoice #</th><th>Ticket / Provider</th><th>Base + Addl + Urgency</th><th>IVA (19%)</th><th>Total</th><th>Deposit Paid</th><th>Balance Due</th><th>Status</th><th>Action</th></tr>
            </thead>
            <tbody>
              ${d.invoices.map(i => `
                <tr>
                  <td class="mono"><strong>${esc(i.invoice_number)}</strong></td>
                  <td>${esc(i.ticket_code)}<div class="muted">${esc(i.provider_name)}</div></td>
                  <td>${cop(i.base_amount)} + ${cop(i.additional_amount)} + ${cop(i.urgency_surcharge)}</td>
                  <td>${cop(i.tax_iva)}</td>
                  <td><strong>${cop(i.total_amount)}</strong></td>
                  <td>${cop(i.deposit_paid)}</td>
                  <td><strong>${cop(i.balance_due)}</strong></td>
                  <td>${badgeStatus(i.status)}</td>
                  <td>
                    ${i.deposit_paid === 0 ? `<button class="btn btn-sm btn-primary" onclick="openInvoicePayModal(${i.id}, 'deposit', '${esc(i.invoice_number)}')">Pay Deposit</button>`
                    : (i.balance_due > 0 ? `<button class="btn btn-sm btn-success" onclick="openInvoicePayModal(${i.id}, 'balance', '${esc(i.invoice_number)}', ${i.balance_due})">Pay Balance</button>` : '<span class="muted">Paid</span>')}
                  </td>
                </tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>

      <div class="card">
        <div class="card-header"><h3 class="card-title">Payment Receipts History</h3></div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Reference</th><th>Type</th><th>Gateway</th><th>Amount</th><th>Status</th><th>Date</th></tr></thead>
            <tbody>
              ${d.payments.map(p => `
                <tr>
                  <td class="mono">${esc(p.reference)}</td>
                  <td>${esc(p.payment_type)}</td>
                  <td>${esc(p.gateway)}</td>
                  <td><strong>${cop(p.amount)}</strong></td>
                  <td>${badgeStatus(p.status)}</td>
                  <td class="muted">${esc(p.created_at)}</td>
                </tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  // C04, C05, C18: Business Profile, Membership, Locations, Support
  return `
    <div class="page-header">
      <div>
        <h1 class="page-title">${es ? 'Perfil Empresarial, Membresía y Soporte' : 'Business Profile, Membership & Customer Support'}</h1>
        <p class="page-subtitle">${es ? 'Actualice los datos permitidos de la empresa, gestione su membresía anual o envíe un caso de soporte.' : 'Update permitted company details, manage annual membership, or submit a support case.'}</p>
      </div>
    </div>

    <div class="grid-2">
      <div class="card">
        <div class="card-header"><h3 class="card-title">Business Profile</h3></div>
        <p><strong>${esc(biz.legal_name)}</strong> • NIT: <strong>${esc(biz.nit)}</strong> • Category: <span class="badge badge-blue">${esc(biz.category)}</span></p>
        <form onsubmit="saveCustomerProfile(event, ${biz.id})">
          <div class="form-grid">
            <div class="form-group"><label>Primary Contact</label><input id="profContact" value="${esc(biz.primary_contact)}" required /></div>
            <div class="form-group"><label>Email</label><input id="profEmail" type="email" value="${esc(biz.email)}" required /></div>
            <div class="form-group"><label>Phone</label><input id="profPhone" value="${esc(biz.phone)}" required /></div>
            <div class="form-group"><label>Address</label><input id="profAddress" value="${esc(biz.address)}" required /></div>
          </div>
          <button type="submit" class="btn btn-primary">Save Profile Details</button>
        </form>
        <hr style="border:none; border-top:1px solid var(--slate-200); margin:14px 0" />
        <h4 style="margin:0 0 8px">Service Locations</h4>
        <div style="margin-bottom:10px">
          ${d.locations.map(l => `<div style="padding:6px 0; border-bottom:1px solid var(--slate-200)"><strong>${esc(l.label)}</strong> — ${esc(l.address)} (${esc(l.territory_name)}) ${l.is_primary ? '<span class="badge badge-blue">Primary</span>' : ''}</div>`).join('')}
        </div>
        <form onsubmit="addLocation(event, ${biz.id})" class="form-grid">
          <input type="text" id="locLabel" placeholder="New location label" required />
          <input type="text" id="locAddress" placeholder="Address" required />
          <select id="locTerritory">
            ${state.bootstrap.territories.map(tr => `<option value="${tr.id}">${esc(tr.name)}</option>`).join('')}
          </select>
          <button type="submit" class="btn btn-sm btn-outline">+ Add Location</button>
        </form>
      </div>

      <div class="card">
        <div class="card-header"><h3 class="card-title">Annual Membership</h3></div>
        <p><strong>Assigned Category:</strong> ${esc(biz.category)} (${esc(biz.classification_mode)})</p>
        <p><strong>Annual Membership Fee:</strong> ${cop(biz.membership_fee)}</p>
        <p><strong>Status:</strong> ${badgeStatus(biz.membership_status)} • Renewal: ${esc(biz.membership_renewal_date || 'Pending initial payment')}</p>
        ${biz.membership_status !== 'active' ? `<button class="btn btn-warning" onclick="openMembershipPayModal('customer', ${biz.id}, ${biz.membership_fee})">Pay Annual Membership</button>` : '<div class="alert alert-success">Annual membership is active.</div>'}
      </div>
    </div>

    <div class="card">
      <div class="card-header"><h3 class="card-title">Customer Support Cases</h3></div>
      <form onsubmit="submitSupport(event, ${biz.id})" class="form-grid" style="margin-bottom:14px">
        <input type="text" id="supRef" placeholder="Reference (e.g., TK-2026-001)" />
        <input type="text" id="supSubj" required placeholder="Subject" />
        <input type="text" id="supDetails" required placeholder="Details..." />
        <button type="submit" class="btn btn-primary">Submit Support Ticket</button>
      </form>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Code</th><th>Reference</th><th>Subject</th><th>Details</th><th>Status</th></tr></thead>
          <tbody>
            ${d.supportTickets.map(s => `<tr><td class="mono">${esc(s.code)}</td><td>${esc(s.reference_code)}</td><td><strong>${esc(s.subject)}</strong></td><td class="muted">${esc(s.details)}</td><td>${badgeStatus(s.status)}</td></tr>`).join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

// ============================================================================
// 2. PROVIDER PORTAL (P01 - P18)
// ============================================================================
function renderProviderPortal() {
  const d = state.providerData;
  if (!d) return '<div class="card">Loading...</div>';
  const p = d.provider;
  const es = state.lang === 'es';

  if (state.tab === 'dashboard') {
    const gross = d.invoices.reduce((s, i) => s + i.subtotal, 0);
    const net = d.invoices.reduce((s, i) => s + i.provider_net_payable, 0);
    return `
      <div class="page-header">
        <div>
          <h1 class="page-title">${esc(p.legal_name)}</h1>
          <p class="page-subtitle">NIT: ${esc(p.nit)} • ${esc(p.summary)}</p>
        </div>
        <div class="flex-row">
          ${badgeStatus(p.onboarding_status)}
          ${badgeStatus('Membership: ' + p.membership_status)}
        </div>
      </div>

      ${p.membership_status !== 'active' ? `
        <div class="alert alert-warn">
          <strong>Provider Membership Pending:</strong> ${cop(p.membership_fee)} —
          <button class="btn btn-sm btn-warning" onclick="openMembershipPayModal('provider', ${p.id}, ${p.membership_fee})">Pay Provider Membership</button>
        </div>` : ''}

      <div class="kpi-grid">
        <div class="kpi-card"><div class="kpi-label">Rating</div><div class="kpi-value">★ ${p.rating_avg}</div><div class="kpi-meta">${p.completed_jobs} completed jobs</div></div>
        <div class="kpi-card"><div class="kpi-label">Matched Requests</div><div class="kpi-value">${d.matchedItems.length}</div><div class="kpi-meta">${d.territories.map(tr => tr.name).join(', ')}</div></div>
        <div class="kpi-card"><div class="kpi-label">Active Tickets</div><div class="kpi-value">${d.tickets.filter(tk => tk.status !== 'completed').length}</div><div class="kpi-meta">${d.tickets.length} total tickets</div></div>
        <div class="kpi-card"><div class="kpi-label">Net Earnings</div><div class="kpi-value">${cop(net)}</div><div class="kpi-meta">Gross: ${cop(gross)}</div></div>
      </div>

      <div class="grid-2">
        <div class="card">
          <div class="card-header"><h3 class="card-title">Provider Notifications</h3></div>
          ${d.notifications.map(n => `
            <div style="padding:8px 0; border-bottom:1px solid var(--slate-200)">
              <strong>${esc(es ? n.title_es : n.title_en)}</strong>
              <div class="muted">${esc(es ? n.message_es : n.message_en)}</div>
            </div>`).join('')}
        </div>
        <div class="card">
          <div class="card-header"><h3 class="card-title">Customer Feedback</h3></div>
          ${d.ratings.length ? d.ratings.map(r => `
            <div style="padding:8px 0; border-bottom:1px solid var(--slate-200)">
              <strong>${esc(r.ticket_code)} — ${'★'.repeat(r.score)}</strong>
              <div class="muted">${esc(r.customer_name)}: "${esc(r.comment)}"</div>
            </div>`).join('') : '<div class="muted">No ratings yet.</div>'}
        </div>
      </div>
    `;
  }

  if (state.tab === 'inbox') {
    return `
      <div class="page-header">
        <div>
          <h1 class="page-title">${es ? 'Bandeja de Solicitudes y Cotizaciones' : 'Matched Request Inbox & Quotations'}</h1>
          <p class="page-subtitle">${es ? 'Privacidad: datos identificativos del cliente permanecen ocultos hasta que acepte la cotización.' : 'Privacy rule (8.1): Customer legal name, NIT & exact address stay hidden until quotation acceptance.'}</p>
        </div>
      </div>

      <div class="alert alert-info">
        <strong>Privacy Guard Active:</strong> Only territory, business tier (Micro/Medium/Enterprise), service category, urgency, and issue summary are shown before quote acceptance.
      </div>

      ${d.matchedItems.length ? d.matchedItems.map(m => `
        <div class="card">
          <div class="card-header">
            <div>
              <span class="mono">${esc(m.request_code)}</span> • <strong>${esc(m.title)}</strong>
              <div class="muted">Service: <strong>${esc(es ? m.name_es : m.name_en)}</strong> • Territory: ${esc(m.territory_name)} • Business Tier: <strong>${esc(m.business_category)}</strong> • Customer: <em>[Restricted until acceptance]</em></div>
            </div>
            <div class="flex-row">${badgeUrgency(m.urgency)} ${badgeStatus(m.item_status)}</div>
          </div>
          <p style="font-size:13px">${esc(m.description)}</p>
          <div class="muted" style="margin-bottom:10px">Reference Pricing: Diagnostic ${cop(m.fixed_diagnostic_fee)} • Base Rate ${cop(m.base_hourly_rate)}/h (${m.estimated_hours}h est.)</div>
          <form class="form-grid" onsubmit="submitQuotation(event, ${m.request_item_id}, ${p.id})">
            <div class="form-group">
              <label>Proposed Price (COP)</label>
              <input type="number" id="qPrice_${m.request_item_id}" required value="${m.my_quotation ? m.my_quotation.proposed_price : (m.base_hourly_rate * m.estimated_hours)}" />
            </div>
            <div class="form-group">
              <label>Estimated Hours</label>
              <input type="number" id="qHours_${m.request_item_id}" required value="${m.my_quotation ? m.my_quotation.estimated_hours : m.estimated_hours}" />
            </div>
            <div class="form-group">
              <label>Availability</label>
              <input type="text" id="qAvail_${m.request_item_id}" required value="${m.my_quotation ? esc(m.my_quotation.availability_note) : 'Inicio en 24h'}" />
            </div>
            <div class="form-group">
              <label>Scope Notes</label>
              <input type="text" id="qNotes_${m.request_item_id}" value="${m.my_quotation ? esc(m.my_quotation.notes) : ''}" placeholder="Deliverables included..." />
            </div>
            <div class="flex-row" style="align-items:flex-end; padding-bottom:10px">
              <button type="submit" class="btn btn-primary">${m.my_quotation ? 'Update Quote' : 'Submit Quote'}</button>
              ${m.my_quotation ? `<button type="button" class="btn btn-outline" onclick="withdrawQuotation(${m.request_item_id}, ${p.id})">Withdraw</button>` : ''}
            </div>
          </form>
        </div>`).join('') : '<div class="card muted">No open matched requests in your territories/services right now.</div>'}

      <div class="card">
        <div class="card-header"><h3 class="card-title">Submitted Quotations History</h3></div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Request</th><th>Service</th><th>Territory</th><th>Proposed Price</th><th>Hours</th><th>Status</th></tr></thead>
            <tbody>
              ${d.myQuotations.map(q => `
                <tr>
                  <td class="mono">${esc(q.request_code)}</td>
                  <td>${esc(q.service_name_en)}</td>
                  <td>${esc(q.territory_name)}</td>
                  <td><strong>${cop(q.proposed_price)}</strong></td>
                  <td>${q.estimated_hours}h</td>
                  <td>${badgeStatus(q.status)}</td>
                </tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  if (state.tab === 'execution') {
    return `
      <div class="page-header">
        <div>
          <h1 class="page-title">${es ? 'Tickets Aceptados, Diagnóstico y Entrega' : 'Accepted Tickets, Diagnosis & Completion'}</h1>
          <p class="page-subtitle">${es ? 'Los datos completos del cliente se revelan tras la aceptación.' : 'Customer contact & exact service address are unlocked upon quote acceptance.'}</p>
        </div>
      </div>

      ${d.tickets.length ? d.tickets.map(tk => {
        const isCompleted = tk.status === 'completed';
        const isPendingApproval = tk.status === 'pending_completion_approval';
        return `
        <div class="card">
          <div class="card-header">
            <div>
              <span class="mono">${esc(tk.code)}</span> • <strong>${esc(tk.service_name_en)}</strong>
              <div class="muted"><strong>Unlocked Customer:</strong> ${esc(tk.customer_name)} (NIT ${esc(tk.customer_nit)}) • ${esc(tk.customer_contact)} (${esc(tk.customer_phone)}) • ${esc(tk.location_label)}: ${esc(tk.location_address)}</div>
            </div>
            <div class="flex-row">${badgeUrgency(tk.urgency)} ${badgeStatus(tk.status)}</div>
          </div>

          ${isPendingApproval ? `<div class="alert alert-info"><strong>Awaiting Customer Completion Approval:</strong> Completion report & deliverables submitted. The customer must approve completion in the <strong>Customer Portal → Tickets & Approvals</strong> to mark this ticket as <code>completed</code>.</div>` : ''}
          ${isCompleted ? `<div class="alert alert-success"><strong>Completed & Approved by Customer:</strong> Service deliverables approved (${tk.actual_hours}h). Invoice & settlement processing active.</div>` : ''}

          <div class="grid-2" style="margin-bottom:0">
            <div>
              <h4 style="margin:6px 0">Diagnosis & Additional Work Proposal</h4>
              <form onsubmit="submitDiagnosis(event, ${tk.id})">
                <div class="form-group"><label>Diagnosis Findings</label><textarea id="diagNotes_${tk.id}" required ${isCompleted ? 'disabled' : ''}>${esc(tk.diagnosis_notes)}</textarea></div>
                ${!isCompleted ? `
                <div class="form-grid">
                  <div class="form-group"><label>Extra Task Description (optional)</label><input type="text" id="diagTask_${tk.id}" placeholder="e.g., Legacy server audit" /></div>
                  <div class="form-group"><label>Additional Hours</label><input type="number" step="0.5" id="diagAddH_${tk.id}" value="0" /></div>
                  <div class="form-group"><label>Additional Cost (COP)</label><input type="number" id="diagAddC_${tk.id}" value="0" /></div>
                </div>
                <button type="submit" class="btn btn-sm btn-primary">Save Diagnosis / Request Approval</button>` : ''}
              </form>
            </div>

            <div>
              <h4 style="margin:6px 0">Execution Hours & Completion</h4>
              <form onsubmit="submitCompletion(event, ${tk.id})">
                <div class="form-grid">
                  <div class="form-group"><label>Actual Hours Worked</label><input type="number" step="0.5" id="compHours_${tk.id}" value="${tk.actual_hours || 4}" required ${isCompleted ? 'disabled' : ''} /></div>
                  <div class="form-group"><label>Deliverables (comma-separated)</label><input type="text" id="compDeliv_${tk.id}" value="${esc((JSON.parse(tk.deliverables_json || '[]').join(', ')) || 'Informe_Tecnico.pdf, Evidencia_Remediacion.zip')}" required ${isCompleted ? 'disabled' : ''} /></div>
                </div>
                <div class="form-group"><label>Completion Notes</label><textarea id="compNotes_${tk.id}" required ${isCompleted ? 'disabled' : ''} placeholder="Summary of work performed and remediation verified...">${esc(tk.completion_notes || tk.execution_notes)}</textarea></div>
                ${!isCompleted ? `
                <div class="flex-row">
                  ${!isPendingApproval ? `<button type="button" class="btn btn-sm btn-outline" onclick="saveExecutionHours(${tk.id})">Save Progress</button>` : ''}
                  <button type="submit" class="btn btn-sm btn-success">${isPendingApproval ? 'Update Completion Submission' : 'Submit Completion for Approval'}</button>
                </div>` : ''}
              </form>
            </div>
          </div>
        </div>`;
      }).join('') : '<div class="card muted">No assigned tickets yet.</div>'}
    `;
  }

  if (state.tab === 'earnings') {
    return `
      <div class="page-header">
        <div>
          <h1 class="page-title">${es ? 'Facturación, Comisiones y Liquidaciones' : 'Invoices, Platform Commission & Settlements'}</h1>
          <p class="page-subtitle">${es ? 'Transparencia en valor bruto, comisión de plataforma y pagos por transferencia/cheque.' : 'Gross service value, platform commission, net payable, and external settlement batches.'}</p>
        </div>
      </div>

      <div class="card">
        <div class="card-header"><h3 class="card-title">Earnings by Ticket / Invoice</h3></div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Invoice</th><th>Ticket</th><th>Customer</th><th>Subtotal (Ex-IVA)</th><th>Commission</th><th>Net Payable</th><th>Customer Payment</th></tr></thead>
            <tbody>
              ${d.invoices.map(i => `
                <tr>
                  <td class="mono">${esc(i.invoice_number)}</td>
                  <td class="mono">${esc(i.ticket_code)}</td>
                  <td>${esc(i.customer_name)}</td>
                  <td>${cop(i.subtotal)}</td>
                  <td>${cop(i.platform_commission)} (${Math.round(i.commission_rate * 100)}%)</td>
                  <td><strong>${cop(i.provider_net_payable)}</strong></td>
                  <td>${badgeStatus(i.status)}</td>
                </tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>

      <div class="card">
        <div class="card-header"><h3 class="card-title">Settlement History</h3></div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Batch</th><th>Period</th><th>Gross</th><th>Commission</th><th>Net Payout</th><th>Method & Ref</th><th>Status</th></tr></thead>
            <tbody>
              ${d.settlements.map(s => `
                <tr>
                  <td class="mono">${esc(s.batch_code)}</td>
                  <td>${esc(s.period_label)}</td>
                  <td>${cop(s.gross_amount)}</td>
                  <td>${cop(s.commission_amount)}</td>
                  <td><strong>${cop(s.net_payout)}</strong></td>
                  <td>${esc(s.payout_method)} • <span class="mono">${esc(s.external_reference)}</span></td>
                  <td>${badgeStatus(s.status)}</td>
                </tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  // P03-P07: Profile, Compliance, Services, Territories, Pricing
  const checklist = JSON.parse(p.checklist_json || '{}');
  return `
    <div class="page-header">
      <div>
        <h1 class="page-title">${es ? 'Perfil, Servicios, Territorios y Cumplimiento' : 'Profile, Services, Territories & Compliance'}</h1>
        <p class="page-subtitle">Board Notes: ${esc(p.board_notes || '—')}</p>
      </div>
    </div>

    <div class="card">
      <div class="card-header"><h3 class="card-title">Provider Profile</h3></div>
      <form onsubmit="saveProviderProfile(event, ${p.id})">
        <div class="form-grid">
          <div class="form-group"><label>Primary Contact</label><input id="provContact" value="${esc(p.primary_contact)}" required /></div>
          <div class="form-group"><label>Email</label><input id="provEmail" type="email" value="${esc(p.email)}" required /></div>
          <div class="form-group"><label>Phone</label><input id="provPhone" value="${esc(p.phone)}" required /></div>
        </div>
        <div class="form-group"><label>Public Capabilities Summary</label><textarea id="provSummary" required>${esc(p.summary)}</textarea></div>
        <button type="submit" class="btn btn-primary">Save Provider Profile</button>
      </form>
    </div>

    <div class="grid-2">
      <div class="card">
        <div class="card-header"><h3 class="card-title">Select Services from Catalogue</h3></div>
        <form onsubmit="updateProviderServices(event, ${p.id})">
          <div class="checkbox-grid" style="margin-bottom:12px">
            ${d.allCatalogue.map(s => `
              <label class="checkbox-card">
                <input type="checkbox" name="provServices" value="${s.id}" ${d.selectedServiceIds.includes(s.id) ? 'checked' : ''} />
                <div><strong>${esc(s.name_en)}</strong><div class="muted">${cop(s.base_hourly_rate)}/h</div></div>
              </label>`).join('')}
          </div>
          <button type="submit" class="btn btn-primary">Save Service Capabilities</button>
        </form>
        <hr style="border:none; border-top:1px solid var(--slate-200); margin:16px 0" />
        <h4 style="margin:0 0 8px">Request Missing Service Category</h4>
        <form onsubmit="requestNewCategory(event, ${p.id})" class="form-grid">
          <input type="text" id="reqCatName" required placeholder="Category name..." />
          <input type="text" id="reqCatJust" required placeholder="Justification..." />
          <button type="submit" class="btn btn-sm btn-outline">Submit to Admin</button>
        </form>
      </div>

      <div class="card">
        <div class="card-header"><h3 class="card-title">Compliance, Territory & Pricing Rules</h3></div>
        <p><strong>Compliance Checklist:</strong></p>
        <ul>
          <li>Chamber of Commerce / NIT: ${checklist.chamber_commerce ? '✅ Verified' : '⏳ Pending'}</li>
          <li>ISO 27001 / Security Certs: ${checklist.iso_cert ? '✅ Verified' : '⏳ Pending'}</li>
          <li>Liability Insurance Policy: ${checklist.insurance_policy ? '✅ Verified' : '⏳ Pending'}</li>
          <li>Technical Board Interview: ${checklist.technical_interview ? '✅ Verified' : '⏳ Pending'}</li>
        </ul>
        <p><strong>Assigned Territories:</strong> ${d.territories.map(tr => `<span class="badge badge-blue">${esc(tr.name)} ${tr.is_exclusive ? '(Exclusive)' : ''}</span>`).join(' ')}</p>
        <p class="muted"><strong>Platform Pricing Rules:</strong> Commission ${Math.round(d.pricingConfig.commission_rate * 100)}% • Urgent +${Math.round(d.pricingConfig.urgency_urgent_surcharge * 100)}% • Critical +${Math.round(d.pricingConfig.urgency_critical_surcharge * 100)}%</p>
        <hr style="border:none; border-top:1px solid var(--slate-200); margin:14px 0" />
        <h4 style="margin:0 0 8px">Uploaded Legal & NIT Documents</h4>
        ${(d.documents && d.documents.length) ? d.documents.map(doc => `
          <div style="padding:6px 0; border-bottom:1px solid var(--slate-200); display:flex; justify-content:space-between; gap:8px; align-items:center">
            <div><span class="badge badge-slate">${esc(doc.doc_type)}</span> <span class="mono">${esc(doc.file_name)}</span></div>
            <a class="btn btn-sm btn-outline" href="/api/documents/${doc.id}" target="_blank">View</a>
          </div>`).join('') : '<div class="muted">No documents uploaded yet.</div>'}
        <form onsubmit="uploadProviderDoc(event, ${p.id})" class="form-grid" style="margin-top:10px">
          <select id="extraDocType">
            <option value="legal_registration">Legal Registration</option>
            <option value="nit_rut">NIT / RUT Certificate</option>
            <option value="compliance_cert">Compliance / ISO Cert</option>
          </select>
          <input id="extraDocFile" type="file" accept=".pdf,.png,.jpg,.jpeg,.doc,.docx" required />
          <button type="submit" class="btn btn-sm btn-primary">Upload Document</button>
        </form>
      </div>
    </div>
  `;
}

// ============================================================================
// 3. ADMIN PORTAL (A01 - A28)
// ============================================================================
function renderAdminPortal() {
  const d = state.adminData;
  if (!d) return '<div class="card">Loading...</div>';
  const k = d.kpis;
  const es = state.lang === 'es';

  if (state.tab === 'overview') {
    return `
      <div class="page-header">
        <div>
          <h1 class="page-title">${es ? 'Panel Ejecutivo y Supervisión' : 'Admin Dashboard & Operational Oversight'}</h1>
          <p class="page-subtitle">${es ? 'Control centralizado de empresas, proveedores, solicitudes, tickets y finanzas.' : 'Centralized control over businesses, providers, matching, tickets, and financial operations.'}</p>
        </div>
      </div>

      <div class="kpi-grid">
        <div class="kpi-card"><div class="kpi-label">Registered Businesses</div><div class="kpi-value">${k.totalBusinesses}</div><div class="kpi-meta">${k.pendingBusinesses} pending review</div></div>
        <div class="kpi-card"><div class="kpi-label">Providers</div><div class="kpi-value">${k.totalProviders}</div><div class="kpi-meta">${k.pendingProviders} pending vetting</div></div>
        <div class="kpi-card"><div class="kpi-label">Open Requests / Active Tickets</div><div class="kpi-value">${k.openRequests} / ${k.activeTickets}</div><div class="kpi-meta">${k.openDisputes} open disputes</div></div>
        <div class="kpi-card"><div class="kpi-label">Gross Billed / Platform Commission</div><div class="kpi-value">${cop(k.grossRevenue)}</div><div class="kpi-meta">Commission: ${cop(k.totalCommissions)}</div></div>
      </div>

      <div class="card">
        <div class="card-header"><h3 class="card-title">Service Requests & Matching Oversight</h3></div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Code</th><th>Business</th><th>Territory</th><th>Urgency</th><th>Quotes</th><th>Status</th></tr></thead>
            <tbody>
              ${d.requests.map(r => `
                <tr>
                  <td class="mono">${esc(r.code)}</td>
                  <td><strong>${esc(r.business_name)}</strong> (${esc(r.business_category)})<div class="muted">${esc(r.title)}</div></td>
                  <td>${esc(r.territory_name)}</td>
                  <td>${badgeUrgency(r.urgency)}</td>
                  <td>${r.quote_count}</td>
                  <td>${badgeStatus(r.status)}</td>
                </tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>

      <div class="card">
        <div class="card-header"><h3 class="card-title">Ticket Operations</h3></div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Ticket</th><th>Business</th><th>Provider</th><th>Service</th><th>Agreed</th><th>Addl Work</th><th>Status</th></tr></thead>
            <tbody>
              ${d.tickets.map(tk => `
                <tr>
                  <td class="mono">${esc(tk.code)}</td>
                  <td>${esc(tk.business_name)}</td>
                  <td>${esc(tk.provider_name)}</td>
                  <td>${esc(tk.service_name_en)}</td>
                  <td>${cop(tk.agreed_price)}</td>
                  <td>${cop(tk.additional_cost)} (${esc(tk.additional_work_status)})</td>
                  <td>${badgeStatus(tk.status)}</td>
                </tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  if (state.tab === 'businesses') {
    return `
      <div class="page-header">
        <div>
          <h1 class="page-title">Business Management & Classification</h1>
          <p class="page-subtitle">Approve/suspend businesses and review Micro / Medium / Enterprise classification.</p>
        </div>
      </div>
      <div class="card">
        <div class="table-wrap">
          <table>
            <thead><tr><th>Legal Name & NIT</th><th>Territory</th><th>Category</th><th>Mode</th><th>Onboarding</th><th>Membership</th><th>Admin Actions</th></tr></thead>
            <tbody>
              ${d.businesses.map(b => `
                <tr>
                  <td><strong>${esc(b.legal_name)}</strong><div class="muted">NIT ${esc(b.nit)} • ${esc(b.primary_contact)}</div></td>
                  <td>${esc(b.territory_name)}</td>
                  <td>
                    <select id="bizCat_${b.id}" style="width:120px">
                      ${['Micro', 'Medium', 'Enterprise'].map(c => `<option ${b.category === c ? 'selected' : ''}>${c}</option>`).join('')}
                    </select>
                  </td>
                  <td class="muted">${esc(b.classification_mode)}</td>
                  <td>${badgeStatus(b.onboarding_status)}</td>
                  <td>${badgeStatus(b.membership_status)}<div class="muted">${cop(b.membership_fee)}</div></td>
                  <td>
                    <div class="flex-row">
                      <button class="btn btn-sm btn-success" onclick="reviewBusiness(${b.id}, 'approved')">Approve</button>
                      <button class="btn btn-sm btn-danger" onclick="reviewBusiness(${b.id}, 'suspended')">Suspend</button>
                    </div>
                  </td>
                </tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  if (state.tab === 'providers') {
    return `
      <div class="page-header">
        <div>
          <h1 class="page-title">Provider Vetting, Board Review & Territories</h1>
          <p class="page-subtitle">Verify NIT & compliance documents, assign territories, and approve/suspend providers.</p>
        </div>
      </div>
      <div class="card">
        <div class="table-wrap">
          <table>
            <thead><tr><th>Provider</th><th>Territories</th><th>Services</th><th>Onboarding</th><th>Membership</th><th>Board Action</th></tr></thead>
            <tbody>
              ${d.providers.map(p => `
                <tr>
                  <td>
                    <strong>${esc(p.legal_name)}</strong>
                    <div class="muted">NIT: <strong>${esc(p.nit)}</strong> • ${esc(p.primary_contact)}</div>
                    <div class="muted">${esc(p.board_notes)}</div>
                    ${(p.documents && p.documents.length) ? `<div style="margin-top:6px; display:flex; gap:6px; flex-wrap:wrap">${p.documents.map(doc => `<a class="badge badge-teal" href="/api/documents/${doc.id}" target="_blank" style="text-decoration:none">${esc(doc.doc_type)}: ${esc(doc.file_name)}</a>`).join('')}</div>` : ''}
                  </td>
                  <td>${p.territories.map(tr => `<span class="badge badge-blue">${esc(tr.name)}${tr.is_exclusive ? ' ★' : ''}</span>`).join(' ') || '<span class="muted">None</span>'}</td>
                  <td class="muted">${p.services.map(s => esc(s.name_en)).join(', ') || 'None'}</td>
                  <td>${badgeStatus(p.onboarding_status)}</td>
                  <td>${badgeStatus(p.membership_status)}</td>
                  <td>
                    <div class="flex-row">
                      <button class="btn btn-sm btn-success" onclick="reviewProvider(${p.id}, 'approved')">Approve</button>
                      <button class="btn btn-sm btn-warning" onclick="reviewProvider(${p.id}, 'info_requested')">Request Info</button>
                      <button class="btn btn-sm btn-danger" onclick="reviewProvider(${p.id}, 'suspended')">Suspend</button>
                    </div>
                  </td>
                </tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>

      <div class="card">
        <div class="card-header"><h3 class="card-title">Territory Coverage Overview</h3></div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Code</th><th>Territory</th><th>Department</th><th>Exclusivity</th><th>Assigned Providers</th></tr></thead>
            <tbody>
              ${d.territories.map(tr => `
                <tr>
                  <td class="mono">${esc(tr.region_code)}</td>
                  <td><strong>${esc(tr.name)}</strong></td>
                  <td>${esc(tr.department)}</td>
                  <td>${badgeStatus(tr.exclusivity_mode)}</td>
                  <td>${tr.provider_count} ${tr.provider_count === 0 ? '<span class="badge badge-red">Uncovered!</span>' : ''}</td>
                </tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  if (state.tab === 'rules') {
    const cfg = d.config;
    return `
      <div class="page-header">
        <div>
          <h1 class="page-title">Catalogue, Pricing & Platform Rules</h1>
          <p class="page-subtitle">Configure global commission, Colombian IVA tax, urgency surcharges, SLAs, and service categories.</p>
        </div>
      </div>

      <div class="grid-2">
        <div class="card">
          <div class="card-header"><h3 class="card-title">Commercial & Tax Rules</h3></div>
          <form onsubmit="savePlatformConfig(event)">
            <div class="form-grid">
              <div class="form-group"><label>Platform Commission Rate (e.g., 0.15 = 15%)</label><input id="cfgComm" type="number" step="0.01" value="${cfg.commission_rate}" /></div>
              <div class="form-group"><label>Colombian IVA Tax Rate (e.g., 0.19 = 19%)</label><input id="cfgIva" type="number" step="0.01" value="${cfg.tax_rate_iva}" /></div>
              <div class="form-group"><label>Deposit Percentage (e.g., 0.30 = 30%)</label><input id="cfgDep" type="number" step="0.01" value="${cfg.deposit_percentage}" /></div>
              <div class="form-group"><label>Urgent Surcharge Rate (e.g., 0.25 = 25%)</label><input id="cfgUrg" type="number" step="0.01" value="${cfg.urgency_urgent_surcharge}" /></div>
              <div class="form-group"><label>Critical Surcharge Rate (e.g., 0.50 = 50%)</label><input id="cfgCrit" type="number" step="0.01" value="${cfg.urgency_critical_surcharge}" /></div>
              <div class="form-group"><label>Critical SLA (Hours)</label><input id="cfgSlaCrit" type="number" value="${cfg.sla_critical_hours}" /></div>
            </div>
            <button type="submit" class="btn btn-primary">Save Platform Configuration</button>
          </form>
        </div>

        <div class="card">
          <div class="card-header"><h3 class="card-title">Provider Requests for New Service Categories</h3></div>
          ${d.categoryRequests.length ? d.categoryRequests.map(cr => `
            <div style="padding:10px 0; border-bottom:1px solid var(--slate-200)">
              <div class="flex-row" style="justify-content:space-between">
                <strong>${esc(cr.requested_name)}</strong>
                ${badgeStatus(cr.status)}
              </div>
              <div class="muted">${esc(cr.provider_name)} — ${esc(cr.justification)}</div>
              ${cr.status === 'pending' ? `
                <div class="flex-row" style="margin-top:6px">
                  <button class="btn btn-sm btn-success" onclick="decideCategoryRequest(${cr.id}, 'approve')">Approve & Add to Catalogue</button>
                  <button class="btn btn-sm btn-danger" onclick="decideCategoryRequest(${cr.id}, 'reject')">Reject</button>
                </div>` : ''}
            </div>`).join('') : '<div class="muted">No category requests.</div>'}
        </div>
      </div>

      <div class="card">
        <div class="card-header"><h3 class="card-title">Service Catalogue Management</h3></div>
        <form onsubmit="createServiceCategory(event)" class="form-grid" style="margin-bottom:14px">
          <input id="catCode" required placeholder="Code (SRV-SOC)" />
          <input id="catNameEn" required placeholder="Name (EN)" />
          <input id="catNameEs" required placeholder="Name (ES)" />
          <input id="catHourly" type="number" required placeholder="Hourly Rate COP" value="220000" />
          <input id="catDiag" type="number" required placeholder="Diagnostic Fee COP" value="400000" />
          <button type="submit" class="btn btn-primary">+ Add Service</button>
        </form>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Code</th><th>Name (EN / ES)</th><th>Diagnostic Fee</th><th>Hourly Rate</th><th>Status</th></tr></thead>
            <tbody>
              ${d.serviceCategories.map(s => `
                <tr>
                  <td class="mono">${esc(s.code)}</td>
                  <td><strong>${esc(s.name_en)}</strong><div class="muted">${esc(s.name_es)}</div></td>
                  <td>${cop(s.fixed_diagnostic_fee)}</td>
                  <td>${cop(s.base_hourly_rate)}/h</td>
                  <td>${badgeStatus(s.active ? 'active' : 'inactive')}</td>
                </tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  if (state.tab === 'operations') {
    return `
      <div class="page-header">
        <div>
          <h1 class="page-title">Disputes, Content, Banners & Notifications</h1>
          <p class="page-subtitle">Resolve cancellations/disputes, manage category-targeted awareness campaigns, and broadcast alerts.</p>
        </div>
      </div>

      <div class="grid-2">
        <div class="card">
          <div class="card-header"><h3 class="card-title">Cancellations & Disputes</h3></div>
          ${d.disputes.length ? d.disputes.map(dp => `
            <div style="padding:10px 0; border-bottom:1px solid var(--slate-200)">
              <div class="flex-row" style="justify-content:space-between">
                <strong>${esc(dp.type.toUpperCase())} (#${dp.id})</strong>
                ${badgeStatus(dp.status)}
              </div>
              <p style="font-size:13px; margin:5px 0">${esc(dp.reason)}</p>
              ${dp.status === 'open' ? `
                <div class="flex-row">
                  <button class="btn btn-sm btn-success" onclick="resolveDispute(${dp.id}, 'resolved', 'completed')">Resolve & Close Ticket</button>
                  <button class="btn btn-sm btn-danger" onclick="resolveDispute(${dp.id}, 'resolved', 'cancelled')">Cancel & Refund</button>
                </div>` : `<div class="muted">Resolution: ${esc(dp.admin_resolution)}</div>`}
            </div>`).join('') : '<div class="muted">No open disputes.</div>'}
        </div>

        <div class="card">
          <div class="card-header"><h3 class="card-title">Broadcast Notification</h3></div>
          <form onsubmit="broadcastNotification(event)">
            <div class="form-grid">
              <div class="form-group"><label>Target Role</label>
                <select id="notRole"><option value="customer">All Customers</option><option value="provider">All Providers</option></select>
              </div>
              <div class="form-group"><label>Channel</label>
                <select id="notChan"><option value="push">Push + In-App</option><option value="in_app">In-App Only</option></select>
              </div>
            </div>
            <div class="form-group"><label>Title</label><input id="notTitle" required placeholder="Security Advisory..." /></div>
            <div class="form-group"><label>Message</label><textarea id="notMsg" required placeholder="Details for users..."></textarea></div>
            <button type="submit" class="btn btn-primary">Send Notification</button>
          </form>
        </div>
      </div>

      <div class="card">
        <div class="card-header"><h3 class="card-title">Awareness Content Publishing</h3></div>
        <form onsubmit="publishContent(event)" class="form-grid" style="margin-bottom:14px">
          <input id="cntTitleEn" required placeholder="Title (EN)" />
          <input id="cntTitleEs" required placeholder="Title (ES)" />
          <select id="cntType"><option value="article">article</option><option value="tip">tip</option><option value="video">video</option></select>
          <select id="cntTarget"><option value="All">All</option><option value="Micro">Micro</option><option value="Medium">Medium</option><option value="Enterprise">Enterprise</option></select>
          <input id="cntSummary" required placeholder="Summary..." />
          <button type="submit" class="btn btn-primary">+ Publish Content</button>
        </form>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Title</th><th>Type</th><th>Target Category</th><th>Status</th><th>Action</th></tr></thead>
            <tbody>
              ${d.content.map(c => `
                <tr>
                  <td><strong>${esc(c.title_en)}</strong><div class="muted">${esc(c.title_es)}</div></td>
                  <td>${esc(c.content_type)}</td>
                  <td><span class="badge badge-blue">${esc(c.target_category)}</span></td>
                  <td>${badgeStatus(c.status)}</td>
                  <td><button class="btn btn-sm btn-outline" onclick="toggleContent(${c.id})">Toggle</button></td>
                </tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  // A19-A27: Finance, Settlements, Reports, Audit Logs
  return `
    <div class="page-header">
      <div>
        <h1 class="page-title">Finance, Settlements, Reports & Audit Logs</h1>
        <p class="page-subtitle">Record external provider payouts (bank transfer/check), export CSV reports, and inspect immutable audit logs.</p>
      </div>
      <div class="flex-row">
        <a class="btn btn-outline" href="/api/export/invoices" target="_blank">Export Invoices CSV</a>
        <a class="btn btn-outline" href="/api/export/tickets" target="_blank">Export Tickets CSV</a>
        <a class="btn btn-outline" href="/api/export/audit" target="_blank">Export Audit CSV</a>
      </div>
    </div>

    <div class="grid-2">
      <div class="card">
        <div class="card-header"><h3 class="card-title">Record Provider Settlement Batch</h3></div>
        <form onsubmit="recordSettlement(event)">
          <div class="form-grid">
            <div class="form-group"><label>Provider</label>
              <select id="setProv">${d.providers.map(p => `<option value="${p.id}">${esc(p.legal_name)}</option>`).join('')}</select>
            </div>
            <div class="form-group"><label>Period</label><input id="setPeriod" value="2026-12 Quincena 1" required /></div>
            <div class="form-group"><label>Gross Amount (COP)</label><input id="setGross" type="number" value="2687500" required /></div>
            <div class="form-group"><label>Commission (COP)</label><input id="setComm" type="number" value="403125" required /></div>
            <div class="form-group"><label>Method</label><select id="setMethod"><option>Bank Transfer</option><option>Check</option></select></div>
            <div class="form-group"><label>External Bank/Check Ref</label><input id="setRef" required placeholder="ACH-BANCOLOMBIA-..." /></div>
          </div>
          <button type="submit" class="btn btn-success">Record External Payout</button>
        </form>
      </div>

      <div class="card">
        <div class="card-header"><h3 class="card-title">Recorded Settlements</h3></div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Batch</th><th>Provider</th><th>Net Payout</th><th>Ref</th><th>Status</th></tr></thead>
            <tbody>
              ${d.settlements.map(s => `
                <tr>
                  <td class="mono">${esc(s.batch_code)}</td>
                  <td>${esc(s.provider_name)}</td>
                  <td><strong>${cop(s.net_payout)}</strong></td>
                  <td class="mono">${esc(s.external_reference)}</td>
                  <td>${badgeStatus(s.status)}</td>
                </tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>
    </div>

    <div class="card">
      <div class="card-header"><h3 class="card-title">Audit Trail</h3></div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Timestamp</th><th>Actor</th><th>Action</th><th>Entity</th><th>Details</th></tr></thead>
          <tbody>
            ${d.auditLogs.map(a => `
              <tr>
                <td class="muted mono">${esc(a.created_at)}</td>
                <td><strong>${esc(a.actor_name)}</strong> <span class="badge badge-slate">${esc(a.actor_role)}</span></td>
                <td class="mono">${esc(a.action)}</td>
                <td class="mono">${esc(a.entity_type)}:${esc(a.entity_id)}</td>
                <td>${esc(a.details)}</td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

// ============================================================================
// ACTION HANDLERS (API Mutations -> Reload SQLite Data)
// ============================================================================
function serviceIconSvg(code) {
  const c = String(code || '').toUpperCase();
  if (c.includes('INC')) {
    return `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>`;
  }
  if (c.includes('COMP')) {
    return `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>`;
  }
  if (c.includes('CLOUD')) {
    return `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>`;
  }
  if (c.includes('ENDP')) {
    return `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/></svg>`;
  }
  return `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>`;
}

window.toggleCatalogueCard = (id) => {
  const idx = state.preselectedServiceIds.indexOf(id);
  if (idx === -1) state.preselectedServiceIds.push(id);
  else state.preselectedServiceIds.splice(idx, 1);
  renderMain();
};

window.startRequestFromCatalogue = () => {
  switchTab('requests');
};

window.saveCustomerProfile = async (e, businessId) => {
  e.preventDefault();
  await api('/api/customer/profile', {
    method: 'POST',
    body: JSON.stringify({
      business_id: businessId,
      primary_contact: document.getElementById('profContact').value,
      email: document.getElementById('profEmail').value,
      phone: document.getElementById('profPhone').value,
      address: document.getElementById('profAddress').value
    })
  });
  showToast('Business profile updated');
  await loadAndRender();
};

window.saveProviderProfile = async (e, providerId) => {
  e.preventDefault();
  await api('/api/provider/profile', {
    method: 'POST',
    body: JSON.stringify({
      provider_id: providerId,
      primary_contact: document.getElementById('provContact').value,
      email: document.getElementById('provEmail').value,
      phone: document.getElementById('provPhone').value,
      summary: document.getElementById('provSummary').value
    })
  });
  showToast('Provider profile updated');
  await loadAndRender();
};

window.markNotificationsRead = async (role, entityId) => {
  await api('/api/notifications/read', { method: 'POST', body: JSON.stringify({ role, entity_id: entityId }) });
  showToast('Notifications marked as read');
  await loadAndRender();
};

window.openMembershipPayModal = (role, entityId, fee) => {
  openModal(`
    <h3>Colombian Payment Gateway</h3>
    <p>Annual Membership Fee: <strong>${cop(fee)}</strong></p>
    <div class="form-group">
      <label>Select Gateway</label>
      <select id="payGateway"><option>PSE Colombia</option><option>Wompi Card</option><option>PayU Latam</option></select>
    </div>
    <div class="flex-row">
      <button class="btn btn-success" onclick="confirmMembershipPay('${role}', ${entityId})">Confirm Payment</button>
      <button class="btn btn-outline" onclick="closeModal()">Cancel</button>
    </div>
  `);
};

window.confirmMembershipPay = async (role, entityId) => {
  const gateway = document.getElementById('payGateway').value;
  const url = role === 'customer' ? '/api/customer/pay-membership' : '/api/provider/pay-membership';
  const payload = role === 'customer' ? { business_id: entityId, gateway } : { provider_id: entityId, gateway };
  const res = await api(url, { method: 'POST', body: JSON.stringify(payload) });
  closeModal();
  showToast(`Membership activated! Ref: ${res.reference}`);
  await loadAndRender();
};

window.openInvoicePayModal = (invoiceId, paymentType, invNum, balanceDue) => {
  openModal(`
    <h3>Pay Invoice ${esc(invNum)} (${esc(paymentType)})</h3>
    ${balanceDue ? `<p>Amount: <strong>${cop(balanceDue)}</strong></p>` : '<p>Paying initial service deposit.</p>'}
    <div class="form-group">
      <label>Colombian Payment Gateway</label>
      <select id="invPayGateway"><option>PSE Colombia</option><option>Wompi Card</option><option>PayU Latam</option></select>
    </div>
    <div class="flex-row">
      <button class="btn btn-success" onclick="confirmInvoicePay(${invoiceId}, '${paymentType}')">Pay Now</button>
      <button class="btn btn-outline" onclick="closeModal()">Cancel</button>
    </div>
  `);
};

window.confirmInvoicePay = async (invoiceId, paymentType) => {
  const gateway = document.getElementById('invPayGateway').value;
  const res = await api(`/api/customer/invoices/${invoiceId}/pay`, { method: 'POST', body: JSON.stringify({ payment_type: paymentType, gateway }) });
  closeModal();
  showToast(`Payment completed (${res.reference})!`);
  await loadAndRender();
};

window.submitServiceRequest = async (e) => {
  e.preventDefault();
  const checked = Array.from(document.querySelectorAll('input[name="reqCategories"]:checked')).map(el => Number(el.value));
  if (!checked.length) return showToast('Please select at least 1 service category');
  const res = await api('/api/customer/requests', {
    method: 'POST',
    body: JSON.stringify({
      business_id: state.businessId,
      location_id: Number(document.getElementById('reqLocation').value),
      urgency: document.getElementById('reqUrgency').value,
      preferred_timing: document.getElementById('reqTiming').value,
      title: document.getElementById('reqTitle').value,
      description: document.getElementById('reqDesc').value,
      service_category_ids: checked
    })
  });
  showToast(`Created ${res.code} • Matched ${res.matchedProvidersCount} providers!`);
  await loadAndRender();
};

window.decideQuotation = async (quoteId, decision) => {
  const res = await api(`/api/customer/quotations/${quoteId}/decide`, { method: 'POST', body: JSON.stringify({ decision }) });
  showToast(decision === 'accept' ? `Accepted! Ticket ${res.ticketCode} & Invoice ${res.invoiceNumber} created.` : 'Quotation declined.');
  await loadAndRender();
};

window.cancelCustomerRequest = async (reqId) => {
  await api(`/api/customer/requests/${reqId}/cancel`, { method: 'POST', body: JSON.stringify({ reason: 'Cancelled before acceptance' }) });
  showToast('Request cancelled');
  await loadAndRender();
};

window.decideAdditionalWork = async (ticketId, decision) => {
  await api(`/api/customer/tickets/${ticketId}/additional-work`, { method: 'POST', body: JSON.stringify({ decision }) });
  showToast(`Additional work ${decision}d and invoice updated.`);
  await loadAndRender();
};

window.decideCompletion = async (ticketId, decision) => {
  await api(`/api/customer/tickets/${ticketId}/completion`, { method: 'POST', body: JSON.stringify({ decision }) });
  showToast('Service completion approved!');
  await loadAndRender();
};

window.raiseTicketDispute = async (ticketId) => {
  const reason = prompt('Describe the issue or dispute reason:');
  if (!reason) return;
  await api(`/api/customer/tickets/${ticketId}/completion`, { method: 'POST', body: JSON.stringify({ decision: 'dispute', reason }) });
  showToast('Dispute opened for admin review.');
  await loadAndRender();
};

window.submitRating = async (e, ticketId) => {
  e.preventDefault();
  const score = Number(document.getElementById(`rateScore_${ticketId}`).value);
  const comment = document.getElementById(`rateComment_${ticketId}`).value;
  await api(`/api/customer/tickets/${ticketId}/rate`, { method: 'POST', body: JSON.stringify({ score, comment }) });
  showToast('Thank you for your feedback!');
  await loadAndRender();
};

window.addLocation = async (e, businessId) => {
  e.preventDefault();
  await api('/api/customer/locations', {
    method: 'POST',
    body: JSON.stringify({
      business_id: businessId,
      label: document.getElementById('locLabel').value,
      address: document.getElementById('locAddress').value,
      territory_id: Number(document.getElementById('locTerritory').value)
    })
  });
  showToast('Location added');
  await loadAndRender();
};

window.onboardBusiness = async (e) => {
  e.preventDefault();
  const res = await api('/api/customer/onboard', {
    method: 'POST',
    body: JSON.stringify({
      legal_name: document.getElementById('obName').value,
      nit: document.getElementById('obNit').value,
      primary_contact: document.getElementById('obContact').value,
      email: document.getElementById('obEmail').value,
      phone: document.getElementById('obPhone').value,
      territory_id: Number(document.getElementById('obTerritory').value),
      address: document.getElementById('obAddress').value,
      questionnaire: { employees: Number(document.getElementById('obEmployees').value) }
    })
  });
  state.businessId = res.businessId;
  showToast(`Business registered! Classified as ${res.category} (${res.onboardingStatus})`);
  await loadAndRender();
};

window.submitSupport = async (e, businessId) => {
  e.preventDefault();
  const res = await api('/api/customer/support', {
    method: 'POST',
    body: JSON.stringify({
      business_id: businessId,
      reference_code: document.getElementById('supRef').value,
      subject: document.getElementById('supSubj').value,
      details: document.getElementById('supDetails').value
    })
  });
  showToast(`Support ticket ${res.code} created`);
  await loadAndRender();
};

// Provider actions
window.submitQuotation = async (e, itemId, providerId) => {
  e.preventDefault();
  await api('/api/provider/quotations', {
    method: 'POST',
    body: JSON.stringify({
      request_item_id: itemId,
      provider_id: providerId,
      proposed_price: Number(document.getElementById(`qPrice_${itemId}`).value),
      estimated_hours: Number(document.getElementById(`qHours_${itemId}`).value),
      availability_note: document.getElementById(`qAvail_${itemId}`).value,
      notes: document.getElementById(`qNotes_${itemId}`).value
    })
  });
  showToast('Quotation submitted!');
  await loadAndRender();
};

window.withdrawQuotation = async (itemId, providerId) => {
  await api('/api/provider/quotations', { method: 'POST', body: JSON.stringify({ request_item_id: itemId, provider_id: providerId, action: 'withdraw' }) });
  showToast('Quotation withdrawn');
  await loadAndRender();
};

window.submitDiagnosis = async (e, ticketId) => {
  e.preventDefault();
  await api(`/api/provider/tickets/${ticketId}/diagnosis`, {
    method: 'POST',
    body: JSON.stringify({
      diagnosis_notes: document.getElementById(`diagNotes_${ticketId}`).value,
      task_description: document.getElementById(`diagTask_${ticketId}`).value,
      additional_hours: Number(document.getElementById(`diagAddH_${ticketId}`).value),
      additional_cost: Number(document.getElementById(`diagAddC_${ticketId}`).value)
    })
  });
  showToast('Diagnosis saved!');
  await loadAndRender();
};

window.saveExecutionHours = async (ticketId) => {
  await api(`/api/provider/tickets/${ticketId}/execution`, {
    method: 'POST',
    body: JSON.stringify({
      actual_hours: Number(document.getElementById(`compHours_${ticketId}`).value),
      execution_notes: document.getElementById(`compNotes_${ticketId}`).value
    })
  });
  showToast('Execution hours saved');
  await loadAndRender();
};

window.submitCompletion = async (e, ticketId) => {
  e.preventDefault();
  await api(`/api/provider/tickets/${ticketId}/complete`, {
    method: 'POST',
    body: JSON.stringify({
      actual_hours: Number(document.getElementById(`compHours_${ticketId}`).value),
      deliverables: document.getElementById(`compDeliv_${ticketId}`).value,
      completion_notes: document.getElementById(`compNotes_${ticketId}`).value
    })
  });
  showToast('Completion submitted for customer approval!');
  await loadAndRender();
};

window.updateProviderServices = async (e, providerId) => {
  e.preventDefault();
  const ids = Array.from(document.querySelectorAll('input[name="provServices"]:checked')).map(el => Number(el.value));
  await api('/api/provider/services', { method: 'POST', body: JSON.stringify({ provider_id: providerId, service_category_ids: ids }) });
  showToast('Service selection updated');
  await loadAndRender();
};

window.requestNewCategory = async (e, providerId) => {
  e.preventDefault();
  await api('/api/provider/services', {
    method: 'POST',
    body: JSON.stringify({
      provider_id: providerId,
      requested_name: document.getElementById('reqCatName').value,
      justification: document.getElementById('reqCatJust').value
    })
  });
  showToast('Category request sent to admin');
  await loadAndRender();
};

window.onboardProvider = async (e) => {
  e.preventDefault();
  const res = await api('/api/provider/onboard', {
    method: 'POST',
    body: JSON.stringify({
      legal_name: document.getElementById('pOnName').value,
      nit: document.getElementById('pOnNit').value,
      primary_contact: document.getElementById('pOnContact').value,
      email: document.getElementById('pOnEmail').value,
      phone: document.getElementById('pOnPhone').value,
      territory_id: Number(document.getElementById('pOnTerr').value)
    })
  });
  state.providerId = res.providerId;
  showToast('Provider submitted for board review!');
  await loadAndRender();
};

window.uploadProviderDoc = async (e, providerId) => {
  e.preventDefault();
  try {
    const docType = document.getElementById('extraDocType').value;
    const payload = await readFilePayload('extraDocFile', docType);
    if (!payload) return;
    await api('/api/provider/documents', {
      method: 'POST',
      body: JSON.stringify({ provider_id: providerId, ...payload })
    });
    showToast('Document uploaded');
    await loadAndRender();
  } catch (err) {
    showToast(err.message);
  }
};

// Admin actions
window.reviewBusiness = async (bizId, onboardingStatus) => {
  const category = document.getElementById(`bizCat_${bizId}`).value;
  await api(`/api/admin/businesses/${bizId}/review`, { method: 'POST', body: JSON.stringify({ onboarding_status: onboardingStatus, category }) });
  showToast(`Business updated (${onboardingStatus} / ${category})`);
  await loadAndRender();
};

window.reviewProvider = async (provId, onboardingStatus) => {
  await api(`/api/admin/providers/${provId}/review`, { method: 'POST', body: JSON.stringify({ onboarding_status: onboardingStatus }) });
  showToast(`Provider status -> ${onboardingStatus}`);
  await loadAndRender();
};

window.savePlatformConfig = async (e) => {
  e.preventDefault();
  await api('/api/admin/config', {
    method: 'POST',
    body: JSON.stringify({
      commission_rate: document.getElementById('cfgComm').value,
      tax_rate_iva: document.getElementById('cfgIva').value,
      deposit_percentage: document.getElementById('cfgDep').value,
      urgency_urgent_surcharge: document.getElementById('cfgUrg').value,
      urgency_critical_surcharge: document.getElementById('cfgCrit').value,
      sla_critical_hours: document.getElementById('cfgSlaCrit').value
    })
  });
  showToast('Platform commercial & SLA configuration saved');
  await loadAndRender();
};

window.decideCategoryRequest = async (id, decision) => {
  await api(`/api/admin/category-requests/${id}/decide`, { method: 'POST', body: JSON.stringify({ decision }) });
  showToast(`Category request ${decision}d`);
  await loadAndRender();
};

window.createServiceCategory = async (e) => {
  e.preventDefault();
  await api('/api/admin/service-categories', {
    method: 'POST',
    body: JSON.stringify({
      code: document.getElementById('catCode').value,
      name_en: document.getElementById('catNameEn').value,
      name_es: document.getElementById('catNameEs').value,
      base_hourly_rate: Number(document.getElementById('catHourly').value),
      fixed_diagnostic_fee: Number(document.getElementById('catDiag').value)
    })
  });
  showToast('Service category added to catalogue');
  await loadAndRender();
};

window.resolveDispute = async (id, status, ticketStatus) => {
  await api(`/api/admin/disputes/${id}/resolve`, {
    method: 'POST',
    body: JSON.stringify({ status, ticket_status: ticketStatus, admin_resolution: `Admin set ticket to ${ticketStatus}` })
  });
  showToast('Dispute resolved');
  await loadAndRender();
};

window.broadcastNotification = async (e) => {
  e.preventDefault();
  await api('/api/admin/notifications', {
    method: 'POST',
    body: JSON.stringify({
      target_role: document.getElementById('notRole').value,
      channel: document.getElementById('notChan').value,
      title_en: document.getElementById('notTitle').value,
      message_en: document.getElementById('notMsg').value
    })
  });
  showToast('Notification broadcasted');
  await loadAndRender();
};

window.publishContent = async (e) => {
  e.preventDefault();
  await api('/api/admin/content', {
    method: 'POST',
    body: JSON.stringify({
      title_en: document.getElementById('cntTitleEn').value,
      title_es: document.getElementById('cntTitleEs').value,
      content_type: document.getElementById('cntType').value,
      target_category: document.getElementById('cntTarget').value,
      summary_en: document.getElementById('cntSummary').value
    })
  });
  showToast('Awareness content published');
  await loadAndRender();
};

window.toggleContent = async (id) => {
  await api('/api/admin/content', { method: 'POST', body: JSON.stringify({ toggle_id: id }) });
  await loadAndRender();
};

window.recordSettlement = async (e) => {
  e.preventDefault();
  const res = await api('/api/admin/settlements', {
    method: 'POST',
    body: JSON.stringify({
      provider_id: Number(document.getElementById('setProv').value),
      period_label: document.getElementById('setPeriod').value,
      gross_amount: Number(document.getElementById('setGross').value),
      commission_amount: Number(document.getElementById('setComm').value),
      payout_method: document.getElementById('setMethod').value,
      external_reference: document.getElementById('setRef').value
    })
  });
  showToast(`Recorded settlement ${res.batchCode}`);
  await loadAndRender();
};

// Initial load: restore session if token exists, otherwise show Login / Register
async function initApp() {
  if (state.token) {
    try {
      const res = await api('/api/auth/session');
      applyAuthenticatedSession(res.user, state.token);
    } catch {
      state.token = '';
      state.user = null;
      localStorage.removeItem('cyberaware_token');
    }
  }
  await loadAndRender();
}

initApp().catch(err => {
  document.getElementById('mainContent').innerHTML = `<div class="alert alert-warn">Error loading prototype: ${esc(err.message)}</div>`;
});
