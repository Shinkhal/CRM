/**
 * Full API regression suite for a running Nexus CRM backend.
 *
 * It walks every route group (auth, business, pipelines, organizations,
 * customers, orders, deals, tasks, notes, campaigns, email templates, delivery
 * logs, audit, search, notifications, workflows, unsubscribe, health), checks
 * RBAC with seeded manager/viewer users, verifies tenant isolation, and cleans
 * up the tenant it created.
 *
 * Run against the dev server (from the backend directory):
 *   API_BASE_URL=http://127.0.0.1:5000 node --import tsx tests/api-regression.mjs
 *
 * Safety: campaign delivery is exercised only against an address that is on
 * the suppression list first, so no real email leaves the machine. The invite
 * endpoint is only called with input that fails before the email is sent.
 */
import { config } from 'dotenv';
import mongoose from 'mongoose';
import argon2 from 'argon2';
import { createHmac, randomBytes } from 'node:crypto';

config();

const BASE = process.env.API_BASE_URL || 'http://127.0.0.1:5000';
// Generated per run: no reusable credential is stored in the repository.
const PASSWORD = `T${randomBytes(9).toString('hex')}aZ9!`;
const stamp = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;

let passed = 0;
let failed = 0;
const failures = [];
const soft = [];

const ok = (label, condition, extra = '') => {
  if (condition) {
    passed += 1;
    console.log(`PASS  ${label}${extra ? ` :: ${extra}` : ''}`);
  } else {
    failed += 1;
    failures.push(label);
    console.log(`FAIL  ${label}${extra ? ` :: ${extra}` : ''}`);
  }
};

const softOk = (label, status, body) => {
  const detail = typeof body === 'string' ? body.slice(0, 160) : JSON.stringify(body)?.slice(0, 160);
  const passedSoft = status >= 200 && status < 300;
  soft.push({ label, status, passed: passedSoft, detail });
  console.log(`${passedSoft ? 'WARN-PASS' : 'WARN'}  ${label} :: http=${status}${detail ? ` ${detail}` : ''}`);
};

const request = async (path, options = {}) => {
  const { method = 'GET', body, token, cookie, headers = {} } = options;
  const res = await fetch(BASE + path, {
    method,
    redirect: 'manual',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
      ...headers,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = text;
  }
  const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
  return {
    status: res.status,
    body: parsed,
    cookie: setCookies[0]?.split(';')[0] || res.headers.get('set-cookie')?.split(';')[0],
    location: res.headers.get('location'),
  };
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const poll = async (fn, predicate, { attempts = 40, delay = 250 } = {}) => {
  let last;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    last = await fn();
    if (predicate(last)) return last;
    await sleep(delay);
  }
  return last;
};

const db = () => mongoose.connection.db;

const wipeTenant = async (businessId, userIds) => {
  const business = new mongoose.Types.ObjectId(businessId);
  const users = userIds.map((id) => new mongoose.Types.ObjectId(id));
  const collections = await db().listCollections().toArray();
  for (const entry of collections) {
    if (entry.name === 'users' || entry.name === 'businesses') continue;
    await db().collection(entry.name).deleteMany({ business }).catch(() => undefined);
  }
  await db().collection('refreshsessions').deleteMany({
    $or: [{ user: { $in: users } }, { userId: { $in: users } }],
  }).catch(() => undefined);
  await db().collection('users').deleteMany({ _id: { $in: users } });
  await db().collection('businesses').deleteMany({ _id: business });
};

// ---------------------------------------------------------------------------
// Family setup
// ---------------------------------------------------------------------------
const adminEmail = `api_admin_${stamp}@example.test`;
const managerEmail = `api_manager_${stamp}@example.test`;
const viewerEmail = `api_viewer_${stamp}@example.test`;
const tenantBEmail = `api_tenant_b_${stamp}@example.test`;
const suppressedEmail = `api_suppressed_${stamp}@example.test`;
const unsubEmail = `api_unsub_${stamp}@example.test`;
const platformEmail = `api_platform_${stamp}@example.test`;
const provisionedAdminEmail = `api_provisioned_${stamp}@example.test`;

let adminToken = '';
let managerToken = '';
let viewerToken = '';
let tenantBToken = '';
let businessId = '';
let adminId = '';
let managerId = '';
let viewerId = '';
let tenantBBusinessId = '';
let tenantBAdminId = '';
let platformToken = '';
let platformUserId = '';
let platformBusinessId = '';
let provisionedAdminId = '';

try {
  // =========================================================================
  // 1. Infrastructure: health + 404
  // =========================================================================
  let r = await request('/health/live');
  ok('GET /health/live', r.status === 200 && r.body?.status === 'alive', `status=${r.status}`);

  r = await request('/health/ready');
  ok(
    'GET /health/ready reports database connectivity',
    [200, 503].includes(r.status) && r.body?.services?.database?.status === 'connected',
    `status=${r.status} redis=${r.body?.services?.redis?.status}`
  );

  r = await request('/api/definitely-not-a-route');
  ok('unknown route returns JSON 404', r.status === 404 && r.body?.status === 'error', `status=${r.status}`);

  // =========================================================================
  // 2. Auth: register, validation, login, me, profile, refresh, logout, demo
  // =========================================================================
  r = await request('/auth/register', { method: 'POST', body: { email: adminEmail } });
  ok('register rejects missing fields', r.status === 400, r.body?.message);

  r = await request('/auth/register', {
    method: 'POST',
    body: { email: 'not-an-email', password: PASSWORD, companyName: 'Bad' },
  });
  ok('register rejects an invalid email', r.status === 400, r.body?.message);

  r = await request('/auth/register', {
    method: 'POST',
    body: { email: `short_${stamp}@example.test`, password: 'short', companyName: 'Short' },
  });
  ok('register rejects a short password', r.status === 400, r.body?.message);

  const registration = await request('/auth/register', {
    method: 'POST',
    body: {
      email: adminEmail,
      password: PASSWORD,
      companyName: 'API Regression Co',
      adminName: 'Regression Admin',
      industry: 'Software',
      currency: 'USD',
    },
  });
  ok('POST /auth/register', registration.status === 201 && !!registration.body?.accessToken, registration.body?.message);
  adminToken = registration.body?.accessToken || '';
  businessId = registration.body?.business?.id || '';
  adminId = registration.body?.user?.id || '';
  const registrationCookie = registration.cookie;
  ok('registration returns the admin role and tenant', registration.body?.user?.role === 'admin' && !!businessId);

  r = await request('/auth/register', {
    method: 'POST',
    body: { email: adminEmail, password: PASSWORD, companyName: 'Duplicate' },
  });
  ok('register rejects a duplicate email', r.status === 409, `status=${r.status} ${r.body?.message || ''}`);

  r = await request('/auth/login', { method: 'POST', body: { email: adminEmail, password: 'WrongPassword1' } });
  ok('login rejects a wrong password', r.status === 401, r.body?.message);

  r = await request('/auth/login', { method: 'POST', body: { email: adminEmail, password: PASSWORD } });
  ok('POST /auth/login', r.status === 200 && !!r.body?.accessToken, r.body?.message);
  adminToken = r.body?.accessToken || adminToken;

  r = await request('/auth/me', { token: adminToken });
  ok('GET /auth/me', r.status === 200 && r.body?.user?.email === adminEmail, `role=${r.body?.user?.role}`);

  r = await request('/auth/profile', { method: 'PUT', token: adminToken, body: { name: 'Regression Admin Renamed' } });
  ok('PUT /auth/profile', r.status === 200 && r.body?.user?.name === 'Regression Admin Renamed', r.body?.message);

  r = await request('/auth/me');
  ok('GET /auth/me without a token is 401', r.status === 401, `status=${r.status}`);

  r = await request('/auth/me', { token: 'not.a.token' });
  ok('GET /auth/me with a bad token is 401', r.status === 401, `status=${r.status}`);

  r = await request('/auth/refresh', { method: 'POST', cookie: registrationCookie, body: {} });
  ok('POST /auth/refresh rotates the cookie', r.status === 200 && !!r.cookie && r.cookie !== registrationCookie, `status=${r.status}`);
  const rotatedCookie = r.cookie;

  r = await request('/auth/refresh', { method: 'POST', cookie: registrationCookie, body: {} });
  ok('refresh replay with the old cookie is rejected', r.status === 403, `status=${r.status}`);

  r = await request('/auth/logout', { method: 'POST', cookie: rotatedCookie, body: {} });
  ok('POST /auth/logout', r.status === 200, r.body?.message);

  r = await request('/auth/refresh', { method: 'POST', cookie: rotatedCookie, body: {} });
  ok('refresh after logout is rejected', r.status === 403, `status=${r.status}`);

  r = await request('/auth/accept-invite', { method: 'POST', body: { token: 'garbage', password: PASSWORD } });
  ok('accept-invite rejects an invalid invite token', r.status === 400, `status=${r.status} ${r.body?.message || ''}`);

  r = await request('/api/business/accept-invite', { method: 'POST', body: {} });
  ok('business accept-invite requires authentication', r.status === 401, `status=${r.status}`);

  r = await request('/auth/demo-login', { method: 'POST', body: { role: 'admin' } });
  ok('POST /auth/demo-login is removed', r.status === 404, `status=${r.status}`);

  // =========================================================================
  // 3. Business: modules, custom fields, team, invites
  // =========================================================================
  r = await request('/api/business/modules', { token: adminToken });
  ok('GET /api/business/modules', r.status === 200 && Array.isArray(r.body?.modules), `modules=${r.body?.modules?.length}`);

  r = await request('/api/business/modules/toggle', { method: 'POST', token: adminToken, body: { moduleId: 'campaigns', enabled: false } });
  ok('POST /api/business/modules/toggle disables a module', r.status === 200 && !r.body?.enabledModules?.includes('campaigns'), r.body?.message);
  r = await request('/api/business/modules/toggle', { method: 'POST', token: adminToken, body: { moduleId: 'campaigns', enabled: true } });
  ok('POST /api/business/modules/toggle re-enables a module', r.status === 200 && r.body?.enabledModules?.includes('campaigns'), r.body?.message);

  r = await request('/api/business/modules/toggle', { method: 'POST', token: adminToken, body: { moduleId: 'nope', enabled: true } });
  ok('module toggle rejects an unknown module', r.status === 400, r.body?.message);

  r = await request('/api/business/modules/toggle', { method: 'POST', token: adminToken, body: { moduleId: 'campaigns', enabled: 'yes' } });
  ok('module toggle rejects a non-boolean enabled flag', r.status === 400, r.body?.message);

  r = await request('/api/business/custom-fields', { method: 'POST', token: adminToken, body: { entity: 'bogus', label: 'X' } });
  ok('custom field rejects an unknown entity', r.status === 400, r.body?.message);

  r = await request('/api/business/custom-fields', { method: 'POST', token: adminToken, body: { entity: 'deal', label: 'Region', type: 'select', options: [] } });
  ok('custom field rejects a select without options', r.status === 400, r.body?.message);

  r = await request('/api/business/custom-fields', { method: 'POST', token: adminToken, body: { entity: 'deal', label: 'Region', type: 'select', options: ['North', 'South'] } });
  ok('POST /api/business/custom-fields', r.status === 201 && !!r.body?.field?.id, r.body?.message);
  const customFieldId = r.body?.field?.id;

  r = await request('/api/business/custom-fields', { method: 'POST', token: adminToken, body: { entity: 'deal', label: 'Region', type: 'text' } });
  ok('custom field rejects a duplicate key', r.status === 400 || r.status === 409, `status=${r.status} ${r.body?.message || ''}`);

  r = await request('/api/business/custom-fields', { token: adminToken });
  ok('GET /api/business/custom-fields', r.status === 200 && r.body?.customFields?.length >= 1, `count=${r.body?.customFields?.length}`);

  r = await request(`/api/business/custom-fields/${customFieldId}`, { method: 'DELETE', token: adminToken });
  ok('DELETE /api/business/custom-fields/:id', r.status === 200 && r.body?.customFields?.length === 0, r.body?.message);

  r = await request('/api/business/team', { token: adminToken });
  ok('GET /api/business/team', r.status === 200 && r.body?.users?.length === 1, `users=${r.body?.users?.length}`);

  r = await request('/api/business/invite', { method: 'POST', token: adminToken, body: { email: `invitee_${stamp}@example.test`, role: 'owner' } });
  ok('invite rejects an unknown role', r.status === 400, r.body?.message);

  // Seed manager + viewer directly so the suite never sends invitation email.
  await mongoose.connect(process.env.MONGODB_URI, {
    dbName: process.env.MONGODB_DB_NAME || 'xeno-crm',
    serverSelectionTimeoutMS: 8000,
  });
  managerId = new mongoose.Types.ObjectId().toString();
  viewerId = new mongoose.Types.ObjectId().toString();
  const passwordHash = await argon2.hash(PASSWORD);
  const businessObjectId = new mongoose.Types.ObjectId(businessId);
  await db().collection('users').insertMany([
    {
      _id: new mongoose.Types.ObjectId(managerId),
      name: 'Regression Manager',
      email: managerEmail,
      password: passwordHash,
      role: 'manager',
      status: 'active',
      isEmailVerified: true,
      business: businessObjectId,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
    {
      _id: new mongoose.Types.ObjectId(viewerId),
      name: 'Regression Viewer',
      email: viewerEmail,
      password: passwordHash,
      role: 'viewer',
      status: 'active',
      isEmailVerified: true,
      business: businessObjectId,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  ]);
  await db().collection('businesses').updateOne(
    { _id: businessObjectId },
    { $push: { users: { $each: [new mongoose.Types.ObjectId(managerId), new mongoose.Types.ObjectId(viewerId)] } } }
  );

  // Platform (super) administrator: no tenant membership, database flag set.
  platformUserId = new mongoose.Types.ObjectId().toString();
  await db().collection('users').insertOne({
    _id: new mongoose.Types.ObjectId(platformUserId),
    name: 'Regression Platform Admin',
    email: platformEmail,
    password: passwordHash,
    role: 'admin',
    status: 'active',
    isEmailVerified: true,
    isPlatformAdmin: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  });

  r = await request('/auth/login', { method: 'POST', body: { email: managerEmail, password: PASSWORD } });
  ok('manager can log in', r.status === 200 && r.body?.user?.role === 'manager', r.body?.message);
  managerToken = r.body?.accessToken || '';

  r = await request('/auth/login', { method: 'POST', body: { email: viewerEmail, password: PASSWORD } });
  ok('viewer can log in', r.status === 200 && r.body?.user?.role === 'viewer', r.body?.message);
  viewerToken = r.body?.accessToken || '';

  r = await request('/auth/login', { method: 'POST', body: { email: platformEmail, password: PASSWORD } });
  ok(
    'platform administrator can log in without a tenant',
    r.status === 200 && r.body?.user?.isPlatformAdmin === true && !r.body?.user?.businessId,
    r.body?.message
  );
  platformToken = r.body?.accessToken || '';

  r = await request('/api/business/team', { token: adminToken });
  ok('team lists the seeded members', r.status === 200 && r.body?.users?.length === 3, `users=${r.body?.users?.length}`);

  // =========================================================================
  // 4. Pipelines
  // =========================================================================
  r = await request('/api/pipelines/default', { token: adminToken });
  ok('GET /api/pipelines/default', r.status === 200 && r.body?.stages?.length === 6, `stages=${r.body?.stages?.length}`);
  const defaultPipelineId = r.body?._id;
  const defaultStages = r.body?.stages || [];

  r = await request('/api/pipelines', { token: adminToken });
  ok('GET /api/pipelines', r.status === 200 && Array.isArray(r.body?.pipelines), `pipelines=${r.body?.pipelines?.length}`);

  const customStages = [
    { key: 'new', label: 'New', color: 'slate', probability: 10, type: 'open' },
    { key: 'done', label: 'Done', color: 'green', probability: 100, type: 'won' },
    { key: 'dropped', label: 'Dropped', color: 'red', probability: 0, type: 'lost' },
  ];
  r = await request('/api/pipelines', { method: 'POST', token: adminToken, body: { name: 'Regression Pipeline', description: 'temp', stages: customStages } });
  ok('POST /api/pipelines', r.status === 201 && r.body?.pipeline?.stages?.length === 3, r.body?.message);
  const regressionPipelineId = r.body?.pipeline?._id;

  r = await request('/api/pipelines', { method: 'POST', token: adminToken, body: { name: 'Regression Pipeline', stages: customStages } });
  ok('pipeline duplicate key rejected', r.status === 409, `status=${r.status}`);

  r = await request('/api/pipelines', { method: 'POST', token: adminToken, body: { name: 'Broken Pipeline', stages: [{ key: 'a', label: 'A', type: 'open' }] } });
  ok('pipeline without won/lost stages rejected', r.status === 400, r.body?.message);

  r = await request(`/api/pipelines/${regressionPipelineId}`, { method: 'PUT', token: adminToken, body: { description: 'updated' } });
  ok('PUT /api/pipelines/:id', r.status === 200 && r.body?.pipeline?.description === 'updated', r.body?.message);

  r = await request(`/api/pipelines/${regressionPipelineId}/default`, { method: 'POST', token: adminToken, body: {} });
  ok('POST /api/pipelines/:id/default', r.status === 200 && r.body?.pipeline?.isDefault === true, r.body?.message);

  r = await request(`/api/pipelines/${defaultPipelineId}/default`, { method: 'POST', token: adminToken, body: {} });
  ok('default pipeline can be restored', r.status === 200 && r.body?.pipeline?.isDefault === true, r.body?.message);

  r = await request(`/api/pipelines/${regressionPipelineId}`, { method: 'DELETE', token: adminToken });
  ok('DELETE /api/pipelines/:id', r.status === 200, r.body?.message);

  // =========================================================================
  // 5. Organizations
  // =========================================================================
  r = await request('/api/organizations', {
    method: 'POST',
    token: adminToken,
    body: {
      name: 'Regression Org',
      industry: 'Software',
      website: 'https://regression.example.test',
      employeeCount: 50,
      annualRevenue: 1500000,
      phone: '+1 555 0100',
      email: `org_${stamp}@example.test`,
    },
  });
  ok('POST /api/organizations', r.status === 201 && r.body?.organization?.name === 'Regression Org', r.body?.message);
  const organizationId = r.body?.organization?._id;

  r = await request('/api/organizations', { method: 'POST', token: adminToken, body: { name: 'Bad Org', employeeCount: 'many' } });
  ok('organization rejects a non-numeric employee count', r.status === 400, r.body?.message);

  r = await request('/api/organizations?search=Regression', { token: adminToken });
  ok('GET /api/organizations?search=', r.status === 200 && r.body?.organizations?.length >= 1, `count=${r.body?.organizations?.length}`);

  r = await request('/api/organizations?industry=Software', { token: adminToken });
  ok('GET /api/organizations?industry=', r.status === 200 && r.body?.organizations?.length >= 1);

  r = await request(`/api/organizations/${organizationId}`, { token: adminToken });
  ok('GET /api/organizations/:id', r.status === 200 && r.body?.organization?._id === organizationId, `contacts=${r.body?.contacts?.length}`);

  r = await request(`/api/organizations/${organizationId}`, { method: 'PUT', token: adminToken, body: { employeeCount: 75 } });
  ok('PUT /api/organizations/:id', r.status === 200 && r.body?.organization?.employeeCount === 75, r.body?.message);

  r = await request(`/api/organizations/${new mongoose.Types.ObjectId()}`, { token: adminToken });
  ok('GET /api/organizations/:id missing is 404', r.status === 404, `status=${r.status}`);

  // =========================================================================
  // 6. Customers: CRUD, scoring, leads, conversion
  // =========================================================================
  r = await request('/api/customers', {
    method: 'POST',
    token: adminToken,
    body: { name: 'Regression Customer', email: `cust_${stamp}@business.example.test`, phone: '555-0101', organizationId, status: 'lead', source: 'website' },
  });
  ok('POST /api/customers', r.status === 201 && r.body?.customer?.name === 'Regression Customer', r.body?.message);
  const customer = r.body?.customer;
  const customerId = customer?._id;
  ok('customer lead score is computed', customer?.leadScore > 0, `score=${customer?.leadScore} temp=${customer?.temperature}`);
  ok('customer links to its organization', String(customer?.organizationId?._id || customer?.organizationId) === organizationId);

  r = await request('/api/customers', { method: 'POST', token: adminToken, body: { name: 'No Email' } });
  ok('customer requires an email', r.status === 400, r.body?.message);

  r = await request('/api/customers', { method: 'POST', token: adminToken, body: { name: 'Bad Email', email: 'nope' } });
  ok('customer rejects an invalid email', r.status === 400, r.body?.message);

  r = await request('/api/customers', { method: 'POST', token: adminToken, body: { name: 'Bad Status', email: `badstatus_${stamp}@example.test`, status: 'vip' } });
  ok('customer rejects an invalid status', r.status === 400, r.body?.message);

  r = await request('/api/customers', { method: 'POST', token: adminToken, body: { name: 'Duplicate', email: `cust_${stamp}@business.example.test` } });
  ok('customer email uniqueness is per tenant', r.status === 409, `status=${r.status}`);

  r = await request('/api/customers?page=1&limit=1', { token: adminToken });
  ok('GET /api/customers pagination envelope', r.status === 200 && r.body?.pagination?.limit === 1 && Array.isArray(r.body?.customers), JSON.stringify(r.body?.pagination));

  r = await request(`/api/customers?status=lead&organizationId=${organizationId}`, { token: adminToken });
  ok('customers filter by status and organization', r.status === 200 && r.body?.customers?.length === 1, `count=${r.body?.customers?.length}`);

  r = await request('/api/customers?search=Regression', { token: adminToken });
  ok('customers filter by search', r.status === 200 && r.body?.customers?.length >= 1);

  r = await request(`/api/customers/${customerId}`, { method: 'PUT', token: adminToken, body: { status: 'contacted', position: 'CTO' } });
  ok('PUT /api/customers/:id', r.status === 200 && r.body?.customer?.status === 'contacted', r.body?.message);

  r = await request(`/api/customers/${customerId}/rescore`, { method: 'POST', token: adminToken, body: {} });
  ok('POST /api/customers/:id/rescore', r.status === 200, `score=${r.body?.customer?.leadScore ?? r.body?.leadScore}`);

  r = await request(`/api/customers/${customerId}/overview`, { token: adminToken });
  ok('GET /api/customers/:id/overview', r.status === 200, `deals=${r.body?.deals?.length ?? '?'}`);

  r = await request('/api/customers/leads', { token: adminToken });
  ok('GET /api/customers/leads', r.status === 200 && Array.isArray(r.body?.leads), `leads=${r.body?.leads?.length}`);

  // Second contact used by orders + campaigns.
  r = await request('/api/customers', {
    method: 'POST',
    token: adminToken,
    body: { name: 'Regression Spender', email: `spender_${stamp}@business.example.test`, status: 'lead' },
  });
  ok('create a second contact for orders/campaigns', r.status === 201);
  const spenderId = r.body?.customer?._id;

  // =========================================================================
  // 7. Orders
  // =========================================================================
  r = await request('/api/orders', { method: 'POST', token: adminToken, body: { customerId: spenderId, amount: 5000 } });
  ok('POST /api/orders', r.status === 201 && r.body?.order?.amount === 5000, r.body?.message);

  r = await request('/api/orders', { method: 'POST', token: adminToken, body: { customerId: spenderId, amount: 'abc' } });
  ok('order rejects a non-numeric amount', r.status === 400, r.body?.message);

  r = await request('/api/orders', { method: 'POST', token: adminToken, body: { amount: 10 } });
  ok('order requires a customerId', r.status === 400, r.body?.message);

  r = await request('/api/orders?page=1&limit=10', { token: adminToken });
  ok('GET /api/orders', r.status === 200 && r.body?.orders?.length === 1, `orders=${r.body?.orders?.length}`);

  r = await request(`/api/customers?search=Regression Spender`, { token: adminToken });
  const spenderAfterOrder = (r.body?.customers || []).find((c) => c._id === spenderId);
  ok('order updates contact totalSpend', spenderAfterOrder?.totalSpend === 5000 && spenderAfterOrder?.totalOrders === 1, `spend=${spenderAfterOrder?.totalSpend} orders=${spenderAfterOrder?.totalOrders}`);

  r = await request('/api/orders', {
    method: 'POST',
    token: adminToken,
    body: { customerId: new mongoose.Types.ObjectId().toString(), amount: 99 },
  });
  ok('order rejects an unknown customer (expected 404)', r.status === 404, `actual=${r.status} ${r.body?.message || ''}`);

  // =========================================================================
  // 8. Deals: CRUD, stage rules, forecasts, custom fields
  // =========================================================================
  const closeDate = new Date(Date.now() + 45 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  r = await request('/api/deals', {
    method: 'POST',
    token: adminToken,
    body: { title: 'Regression Deal', customerId, value: 100000, stage: 'proposal', expectedCloseDate: closeDate, priority: 'high' },
  });
  ok('POST /api/deals', r.status === 201 && r.body?.deal?.stage === 'proposal', r.body?.message);
  const dealMain = r.body?.deal;
  ok('deal probability derives from the stage (50%)', dealMain?.probability === 50, `probability=${dealMain?.probability}`);

  r = await request('/api/deals', { method: 'POST', token: adminToken, body: { title: 'Unknown customer', customerId: new mongoose.Types.ObjectId().toString() } });
  ok('deal requires a customer in the tenant', r.status === 404, `status=${r.status}`);

  r = await request('/api/deals', { method: 'POST', token: adminToken, body: { title: 'Bad stage', customerId, stage: 'not_a_stage' } });
  ok('deal rejects an unknown stage', r.status === 400, r.body?.message);

  r = await request('/api/deals', { method: 'POST', token: adminToken, body: { title: 'Lost at creation', customerId, stage: 'lost' } });
  ok('deal rejects a lost stage without a reason', r.status === 400, r.body?.message);

  r = await request(`/api/deals/${dealMain?._id}`, { method: 'PUT', token: adminToken, body: { stage: 'negotiation' } });
  ok('PUT /api/deals/:id moves the stage', r.status === 200 && r.body?.deal?.stage === 'negotiation', r.body?.message);

  r = await request(`/api/deals/${dealMain?._id}`, { method: 'PUT', token: adminToken, body: { stage: 'lost' } });
  ok('lost stage without a reason is rejected', r.status === 400, r.body?.message);

  r = await request('/api/deals', { method: 'POST', token: adminToken, body: { title: 'Regression Lost Deal', customerId, value: 2500, stage: 'lead' } });
  const dealLostId = r.body?.deal?._id;
  r = await request(`/api/deals/${dealLostId}`, { method: 'PUT', token: adminToken, body: { stage: 'lost', lostReason: 'Pricing' } });
  ok('lost stage with a reason is accepted', r.status === 200 && r.body?.deal?.probability === 0, r.body?.message);

  r = await request('/api/deals', { method: 'POST', token: adminToken, body: { title: 'Regression Won Deal', customerId, value: 7500, stage: 'proposal', expectedCloseDate: closeDate } });
  const dealWonId = r.body?.deal?._id;

  r = await request('/api/deals', { method: 'POST', token: adminToken, body: { title: 'Regression Temp Deal', customerId, value: 1 } });
  const dealTempId = r.body?.deal?._id;
  r = await request(`/api/deals/${dealTempId}`, { method: 'DELETE', token: adminToken });
  ok('DELETE /api/deals/:id', r.status === 200, r.body?.message);
  r = await request(`/api/deals/${dealTempId}`, { method: 'DELETE', token: adminToken });
  ok('deleting a missing deal is 404', r.status === 404, `status=${r.status}`);

  r = await request(`/api/deals?customerId=${customerId}`, { token: adminToken });
  ok('GET /api/deals?customerId=', r.status === 200 && r.body?.deals?.length >= 3, `deals=${r.body?.deals?.length}`);

  r = await request('/api/deals?stage=proposal&search=Regression', { token: adminToken });
  ok('GET /api/deals filters stage + search', r.status === 200 && r.body?.deals?.length >= 1);

  r = await request('/api/deals/pipeline-summary', { token: adminToken });
  ok('GET /api/deals/pipeline-summary', r.status === 200 && typeof r.body?.weightedForecast === 'number', `weighted=${r.body?.weightedForecast}`);
  ok('pipeline summary reports lost reasons', Array.isArray(r.body?.lostReasons) && r.body.lostReasons.some((x) => x.reason === 'Pricing'));

  r = await request('/api/deals/forecast?months=6&granularity=month', { token: adminToken });
  ok('GET /api/deals/forecast (month)', r.status === 200 && Array.isArray(r.body?.forecast) && r.body.forecast.length === 6, `buckets=${r.body?.forecast?.length}`);

  r = await request('/api/deals/forecast?months=12&granularity=quarter', { token: adminToken });
  ok('GET /api/deals/forecast (quarter)', r.status === 200 && r.body?.granularity === 'quarter' && Array.isArray(r.body?.forecast));

  // =========================================================================
  // 9. Tasks
  // =========================================================================
  const dueDate = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString();
  r = await request('/api/tasks', {
    method: 'POST',
    token: adminToken,
    body: { title: 'Regression Task', description: 'follow up', dueDate, priority: 'high', relatedDeal: dealMain?._id, relatedCustomer: customerId, assignedTo: adminId },
  });
  ok('POST /api/tasks', r.status === 201 && r.body?.task?.title === 'Regression Task', r.body?.message);
  const taskId = r.body?.task?._id;

  r = await request('/api/tasks', { method: 'POST', token: adminToken, body: { title: 'Bad task', priority: 'urgent' } });
  ok('task rejects an invalid priority', r.status === 400, r.body?.message);

  r = await request(`/api/tasks?dealId=${dealMain?._id}`, { token: adminToken });
  ok('GET /api/tasks?dealId=', r.status === 200 && r.body?.tasks?.length === 1, `tasks=${r.body?.tasks?.length}`);

  r = await request(`/api/tasks?customerId=${customerId}&status=todo&priority=high`, { token: adminToken });
  ok('GET /api/tasks filters customer/status/priority', r.status === 200 && r.body?.tasks?.length === 1);

  r = await request('/api/tasks?search=Regression', { token: adminToken });
  ok('GET /api/tasks?search=', r.status === 200 && r.body?.tasks?.length >= 1);

  r = await request('/api/tasks?overdue=true', { token: adminToken });
  ok('GET /api/tasks?overdue=true', r.status === 200 && Array.isArray(r.body?.tasks), `tasks=${r.body?.tasks?.length}`);

  r = await request(`/api/tasks/${taskId}`, { method: 'PUT', token: adminToken, body: { status: 'bogus' } });
  ok('task rejects an invalid status', r.status === 400, r.body?.message);

  r = await request(`/api/tasks/${taskId}`, { method: 'PUT', token: adminToken, body: { status: 'completed' } });
  ok('PUT /api/tasks/:id completes the task', r.status === 200 && r.body?.task?.status === 'completed', r.body?.message);

  // =========================================================================
  // 10. Notes + timeline
  // =========================================================================
  r = await request('/api/notes', { method: 'POST', token: adminToken, body: { content: 'Admin regression note', relatedDeal: dealMain?._id, relatedCustomer: customerId } });
  ok('POST /api/notes', r.status === 201 && r.body?.note?.content === 'Admin regression note', r.body?.message);
  const adminNoteId = r.body?.note?._id;

  r = await request('/api/notes', { method: 'POST', token: adminToken, body: { content: '   ' } });
  ok('note rejects empty content', r.status === 400, r.body?.message);

  r = await request(`/api/notes?dealId=${dealMain?._id}`, { token: adminToken });
  ok('GET /api/notes?dealId=', r.status === 200 && r.body?.notes?.length >= 1);

  r = await request(`/api/notes/timeline?dealId=${dealMain?._id}`, { token: adminToken });
  const timelineTypes = new Set((Array.isArray(r.body) ? r.body : []).map((item) => item.type));
  ok('GET /api/notes/timeline merges activity', r.status === 200 && timelineTypes.has('note') && timelineTypes.has('audit'), `types=${[...timelineTypes].join(',')}`);

  r = await request(`/api/notes/${adminNoteId}/pin`, { method: 'PATCH', token: adminToken, body: {} });
  ok('PATCH /api/notes/:id/pin', r.status === 200 && r.body?.note?.isPinned === true, r.body?.message);

  // =========================================================================
  // 11. Audit + search
  // =========================================================================
  r = await request('/api/audit?entity=deal&action=update', { token: adminToken });
  ok('GET /api/audit', r.status === 200 && r.body?.entries?.length >= 1, `entries=${r.body?.entries?.length}`);

  r = await request('/api/audit?entity=bogus', { token: adminToken });
  ok('audit rejects an unknown entity', r.status === 400, r.body?.message);

  r = await request(`/api/audit/deal/${dealMain?._id}`, { token: adminToken });
  ok('GET /api/audit/:entity/:entityId', r.status === 200 && Array.isArray(r.body) && r.body.length >= 2, `entries=${r.body?.length}`);

  r = await request(`/api/audit/task/${taskId}`, { token: adminToken });
  ok('task changes are audited', r.status === 200 && r.body?.length >= 1, `entries=${r.body?.length}`);

  r = await request('/api/search?q=a', { token: adminToken });
  ok('search rejects a single-character query', r.status === 400, r.body?.message);

  r = await request('/api/search?q=Regression', { token: adminToken });
  ok('GET /api/search', r.status === 200 && r.body?.results?.customers !== undefined, `total=${r.body?.total}`);

  // =========================================================================
  // 12. Email templates
  // =========================================================================
  r = await request('/api/email-templates', { method: 'POST', token: adminToken, body: { name: 'Regression Template', subject: 'Hi {{name}}', body: 'Hello {{name}}' } });
  ok('POST /api/email-templates', r.status === 201, r.body?.message);
  const templateId = r.body?.template?._id;

  r = await request('/api/email-templates', { method: 'POST', token: adminToken, body: { name: 'Regression Template', subject: 'x', body: 'y' } });
  ok('email template name is unique per tenant', r.status === 409, `status=${r.status}`);

  r = await request('/api/email-templates', { token: adminToken });
  ok('GET /api/email-templates', r.status === 200 && r.body?.templates?.length === 1);

  r = await request(`/api/email-templates/${templateId}`, { method: 'PUT', token: adminToken, body: { subject: 'Updated {{name}}' } });
  ok('PUT /api/email-templates/:id', r.status === 200 && r.body?.template?.subject === 'Updated {{name}}', r.body?.message);

  // =========================================================================
  // 13. Campaigns, segmentation, suppression, delivery logs
  // =========================================================================
  r = await request('/api/campaigns/preview', { method: 'POST', token: adminToken, body: { segmentRules: {} } });
  ok('POST /api/campaigns/preview', r.status === 200 && r.body?.total >= 2, `total=${r.body?.total}`);

  r = await request('/api/campaigns/preview', { method: 'POST', token: adminToken, body: { segmentRules: { totalSpend: { gte: 1000 } } } });
  ok('preview supports numeric operators', r.status === 200 && r.body?.total >= 1, `total=${r.body?.total}`);

  r = await request('/api/campaigns/preview', { method: 'POST', token: adminToken, body: { segmentRules: { password: { gte: 1 } } } });
  ok('preview rejects a non-allowlisted field', r.status === 400, r.body?.message);

  r = await request('/api/campaigns', { method: 'POST', token: adminToken, body: { name: 'Regression Campaign', message: 'Hello {{name}}', segmentRules: {} } });
  ok('POST /api/campaigns', r.status === 201 && r.body?.campaign?.message === 'Hello {{name}}', r.body?.message);
  const campaignId = r.body?.campaign?._id;

  r = await request('/api/campaigns', { method: 'POST', token: adminToken, body: { name: 'No message', segmentRules: {} } });
  ok('campaign requires name, message and rules', r.status === 400, r.body?.message);

  r = await request(`/api/campaigns/${campaignId}`, { method: 'PUT', token: adminToken, body: { name: 'Regression Campaign Updated' } });
  ok('PUT /api/campaigns/:id', r.status === 200 && r.body?.campaign?.name === 'Regression Campaign Updated', r.body?.message);

  r = await request('/api/campaigns/stats', { token: adminToken });
  ok('GET /api/campaigns/stats', r.status === 200 && Array.isArray(r.body) && r.body.length === 1, `campaigns=${r.body?.length}`);

  r = await request(`/api/campaigns/${campaignId}`, { method: 'DELETE', token: adminToken });
  ok('DELETE /api/campaigns/:id', r.status === 200, r.body?.message);

  // --- suppression + a delivery that never reaches SMTP -------------------
  r = await request('/api/customers', { method: 'POST', token: adminToken, body: { name: 'Suppressed Contact', email: suppressedEmail } });
  ok('create the suppressed contact', r.status === 201);

  r = await request('/api/logs/suppression', { method: 'POST', token: adminToken, body: { email: suppressedEmail, reason: 'bounce' } });
  ok('POST /api/logs/suppression', r.status === 201, r.body?.message);

  r = await request('/api/logs/suppression', { method: 'POST', token: adminToken, body: { email: `x_${stamp}@example.test`, reason: 'nonsense' } });
  ok('suppression rejects an invalid reason', r.status === 400, r.body?.message);

  r = await request('/api/logs/suppression', { token: adminToken });
  ok('GET /api/logs/suppression', r.status === 200 && r.body?.entries?.length === 1, `entries=${r.body?.entries?.length}`);

  r = await request('/api/campaigns', {
    method: 'POST',
    token: adminToken,
    body: { name: 'Suppression Campaign', message: 'Should never send', segmentRules: { email: { eq: suppressedEmail } } },
  });
  const suppressedCampaignId = r.body?.campaign?._id;
  ok('create a campaign for the suppressed contact', r.status === 201, `audience=${r.body?.campaign?.audienceSize}`);

  r = await request('/api/logs/simulate', { method: 'POST', token: adminToken, body: { campaignId: suppressedCampaignId } });
  ok('POST /api/logs/simulate queues the campaign', r.status === 202 && !!r.body?.jobId, `status=${r.status}`);

  r = await request('/api/logs/simulate', { method: 'POST', token: adminToken, body: { campaignId: suppressedCampaignId } });
  ok('re-submitting the same campaign is idempotent', r.status === 202, r.body?.message);

  r = await request('/api/logs/simulate', { method: 'POST', token: adminToken, body: {} });
  ok('simulate requires a campaignId', r.status === 400, r.body?.message);

  r = await request('/api/logs/simulate', { method: 'POST', token: adminToken, body: { campaignId: new mongoose.Types.ObjectId().toString() } });
  ok('simulate rejects an unknown campaign', r.status === 404, `status=${r.status}`);

  r = await poll(
    () => request(`/api/logs/${suppressedCampaignId}`, { token: adminToken }),
    (res) => (res.body?.logs?.length || 0) >= 1
  );
  const deliveryLog = r.body?.logs?.[0];
  ok('delivery logs a SKIPPED recipient', r.body?.logs?.length === 1 && deliveryLog?.status === 'SKIPPED', `status=${deliveryLog?.status}`);

  r = await request('/api/logs/receipt', { method: 'POST', token: adminToken, body: { logId: deliveryLog?._id, status: 'BOGUS' } });
  ok('receipt rejects an invalid status', r.status === 400, r.body?.message);

  r = await request('/api/logs/receipt', { method: 'POST', token: adminToken, body: { logId: deliveryLog?._id, status: 'SENT' } });
  ok('POST /api/logs/receipt', r.status === 200 && r.body?.log?.status === 'SENT', r.body?.message);

  r = await request(`/api/campaigns/${suppressedCampaignId}`, { method: 'DELETE', token: adminToken });
  ok('DELETE the delivered campaign', r.status === 200, `status=${r.status} ${r.body?.message || ''}`);

  // --- unsubscribe (public, HMAC signed) ----------------------------------
  const unsubToken = createHmac('sha256', process.env.JWT_SECRET)
    .update(`${businessId}:${unsubEmail.toLowerCase()}`)
    .digest('base64url');
  r = await request(`/api/unsubscribe?business=${businessId}&email=${encodeURIComponent(unsubEmail)}&token=${unsubToken}`);
  ok('GET /api/unsubscribe with a valid token', r.status === 200, r.body?.message);

  r = await request(`/api/unsubscribe?business=${businessId}&email=${encodeURIComponent(unsubEmail)}&token=bad`);
  ok('unsubscribe rejects an invalid token', r.status === 400, r.body?.message);

  r = await request('/api/unsubscribe');
  ok('unsubscribe requires its query parameters', r.status === 400, r.body?.message);

  r = await request('/api/logs/suppression', { token: adminToken });
  const suppressionEntries = r.body?.entries || [];
  ok('unsubscribe is added to the suppression list', suppressionEntries.some((e) => e.email === unsubEmail), `entries=${suppressionEntries.length}`);
  const manualSuppression = suppressionEntries.find((e) => e.email === suppressedEmail);
  r = await request(`/api/logs/suppression/${manualSuppression?._id}`, { method: 'DELETE', token: adminToken });
  ok('DELETE /api/logs/suppression/:id', r.status === 200, r.body?.message);

  // =========================================================================
  // 14. Workflows + notifications
  // =========================================================================
  r = await request('/api/workflows/catalogue', { token: adminToken });
  ok('GET /api/workflows/catalogue', r.status === 200 && r.body?.events?.length >= 15 && r.body?.actions?.length >= 10, `events=${r.body?.events?.length} actions=${r.body?.actions?.length}`);

  r = await request('/api/workflows', { token: adminToken });
  ok('GET /api/workflows seeds the starter workflows', r.status === 200 && r.body?.workflows?.length >= 5, `count=${r.body?.workflows?.length}`);

  r = await request('/api/workflows/validate', { method: 'POST', token: adminToken, body: { expression: 'doc.value >= 1000 && doc.stage == "negotiation"' } });
  ok('workflow expression validates', r.status === 200 && r.body?.valid === true, r.body?.error);

  r = await request('/api/workflows/validate', { method: 'POST', token: adminToken, body: { expression: 'doc.' } });
  ok('invalid workflow expression is reported', r.status === 200 && r.body?.valid === false, r.body?.error);

  r = await request('/api/workflows', { method: 'POST', token: adminToken, body: { trigger: { event: 'deal.created' }, actions: [{ actionType: 'create_task', params: { title: 'x' } }] } });
  ok('workflow requires a name', r.status === 400, r.body?.message);

  r = await request('/api/workflows', { method: 'POST', token: adminToken, body: { name: `Bad Event ${stamp}`, trigger: { event: 'nope' }, actions: [{ actionType: 'create_task', params: { title: 'x' } }] } });
  ok('workflow rejects an unknown event', r.status === 400, r.body?.message);

  r = await request('/api/workflows', { method: 'POST', token: adminToken, body: { name: `No Actions ${stamp}`, trigger: { event: 'deal.created' }, actions: [] } });
  ok('workflow requires at least one action', r.status === 400, r.body?.message);

  r = await request('/api/workflows', { method: 'POST', token: adminToken, body: { name: `Bad Action ${stamp}`, trigger: { event: 'deal.created' }, actions: [{ actionType: 'nope', params: {} }] } });
  ok('workflow rejects an unknown action', r.status === 400, r.body?.message);

  r = await request('/api/workflows', { method: 'POST', token: adminToken, body: { name: `Bad Condition ${stamp}`, trigger: { event: 'deal.created' }, conditions: 'doc.value >', actions: [{ actionType: 'create_task', params: { title: 'x' } }] } });
  ok('workflow rejects an invalid condition', r.status === 400, r.body?.message);

  r = await request('/api/workflows', {
    method: 'POST',
    token: adminToken,
    body: {
      name: `Regression Notify ${stamp}`,
      description: 'Notifies the triggering user when a deal is won',
      trigger: { event: 'deal.won' },
      actions: [{ actionType: 'send_notification', params: { recipients: 'triggering_user', title: 'Deal won: {{doc.title}}', message: 'Regression notification' } }],
    },
  });
  ok('POST /api/workflows', r.status === 201, r.body?.message);
  const notifyWorkflowId = r.body?.workflow?._id;

  r = await request(`/api/workflows/${notifyWorkflowId}`, { method: 'PUT', token: adminToken, body: { description: 'Updated notification flow' } });
  ok('PUT /api/workflows/:id', r.status === 200 && r.body?.workflow?.description === 'Updated notification flow', r.body?.message);

  r = await request(`/api/workflows/${notifyWorkflowId}/toggle`, { method: 'POST', token: adminToken, body: { enabled: false } });
  ok('POST /api/workflows/:id/toggle', r.status === 200 && r.body?.workflow?.enabled === false, r.body?.message);
  r = await request(`/api/workflows/${notifyWorkflowId}/toggle`, { method: 'POST', token: adminToken, body: { enabled: true } });
  ok('workflow can be re-enabled', r.status === 200 && r.body?.workflow?.enabled === true, r.body?.message);

  r = await request('/api/workflows', { token: adminToken });
  ok('GET /api/workflows lists every workflow', r.status === 200 && r.body?.workflows?.length >= 6, `count=${r.body?.workflows?.length}`);

  // Fire the event: move the won deal to the won stage.
  r = await request(`/api/deals/${dealWonId}`, { method: 'PUT', token: adminToken, body: { stage: 'won' } });
  ok('won stage stamps the deal as won', r.status === 200 && r.body?.deal?.stage === 'won', r.body?.message);

  r = await poll(
    () => request('/api/notifications?unread=true', { token: adminToken }),
    (res) => (res.body?.notifications?.length || 0) >= 1
  );
  ok('workflow created an in-app notification', r.status === 200 && r.body?.notifications?.length >= 1, `notifications=${r.body?.notifications?.length}`);
  const notificationId = r.body?.notifications?.[0]?._id;

  r = await request('/api/notifications/unread-count', { token: adminToken });
  ok('GET /api/notifications/unread-count', r.status === 200 && r.body?.unreadCount >= 1, `unread=${r.body?.unreadCount}`);

  r = await request(`/api/notifications/${notificationId}/read`, { method: 'PATCH', token: adminToken, body: {} });
  ok('PATCH /api/notifications/:id/read', r.status === 200 && r.body?.notification?.read === true, r.body?.message);

  r = await request('/api/notifications/read-all', { method: 'POST', token: adminToken, body: {} });
  ok('POST /api/notifications/read-all', r.status === 200 && typeof r.body?.updated === 'number', r.body?.message);

  r = await request('/api/workflows/runs', { token: adminToken });
  ok('GET /api/workflows/runs', r.status === 200 && Array.isArray(r.body?.runs), `runs=${r.body?.runs?.length}`);
  const workflowRun = (r.body?.runs || []).find((run) => String(run.workflowId) === String(notifyWorkflowId));
  ok('notification workflow run was recorded', !!workflowRun);

  if (workflowRun) {
    r = await request(`/api/workflows/runs/${workflowRun._id}`, { token: adminToken });
    ok('GET /api/workflows/runs/:runId', r.status === 200 && !!r.body?.run, `status=${r.body?.run?.status}`);
  }

  r = await request(`/api/notifications/${notificationId}`, { method: 'DELETE', token: adminToken });
  ok('DELETE /api/notifications/:id', r.status === 200, r.body?.message);

  // Manual workflow + run-now
  r = await request('/api/workflows', {
    method: 'POST',
    token: adminToken,
    body: {
      name: `Regression Manual ${stamp}`,
      trigger: { event: 'manual' },
      actions: [{ actionType: 'create_task', params: { title: 'Manual run for {{doc.title}}', dueIn: '1 day' } }],
    },
  });
  const manualWorkflowId = r.body?.workflow?._id;
  ok('create a manual workflow', r.status === 201, r.body?.message);

  r = await request(`/api/workflows/${manualWorkflowId}/run`, { method: 'POST', token: adminToken, body: { entity: 'deal', entityId: dealMain?._id } });
  ok('POST /api/workflows/:id/run executes on demand', r.status === 200 && r.body?.run?.status === 'completed', `status=${r.body?.run?.status}`);

  r = await request(`/api/workflows/${manualWorkflowId}/run`, { method: 'POST', token: adminToken, body: { entity: 'bogus', entityId: dealMain?._id } });
  ok('run-now rejects an unknown entity', r.status === 400, r.body?.message);

  r = await request(`/api/workflows/${manualWorkflowId}/run`, { method: 'POST', token: adminToken, body: { entity: 'deal', entityId: new mongoose.Types.ObjectId().toString() } });
  ok('run-now rejects a missing record', r.status === 404, `status=${r.status}`);

  r = await request('/api/workflows/sweep/overdue', { method: 'POST', token: adminToken, body: {} });
  ok('POST /api/workflows/sweep/overdue', r.status === 200 && typeof r.body?.raised === 'number', `raised=${r.body?.raised}`);

  r = await request(`/api/workflows/${manualWorkflowId}`, { method: 'DELETE', token: adminToken });
  ok('DELETE /api/workflows/:id', r.status === 200, r.body?.message);
  r = await request(`/api/workflows/${notifyWorkflowId}`, { method: 'DELETE', token: adminToken });
  ok('delete the notification workflow', r.status === 200, r.body?.message);

  // =========================================================================
  // 15. Dashboard
  // =========================================================================
  r = await request('/api/dashboard/summary', { token: adminToken });
  ok('GET /api/dashboard/summary', r.status === 200 && r.body?.totalCustomers >= 3, `customers=${r.body?.totalCustomers} revenue=${r.body?.totalRevenue}`);

  r = await request('/api/dashboard/insights', { token: viewerToken });
  ok('dashboard insights reject a viewer', r.status === 403, `status=${r.status}`);

  // =========================================================================
  // 16. RBAC
  // =========================================================================
  r = await request('/api/customers', { token: managerToken });
  ok('manager can read customers', r.status === 200);

  r = await request('/api/customers', { method: 'POST', token: managerToken, body: { name: 'Manager Contact', email: `mgr_cust_${stamp}@example.test` } });
  ok('manager can create a customer', r.status === 201);
  const managerCustomerId = r.body?.customer?._id;

  r = await request(`/api/customers/${managerCustomerId}`, { method: 'DELETE', token: managerToken });
  ok('manager cannot delete a customer', r.status === 403, `status=${r.status}`);

  r = await request('/api/deals', { method: 'POST', token: viewerToken, body: { title: 'Viewer Deal', customerId } });
  ok('viewer cannot create a deal', r.status === 403, `status=${r.status}`);

  r = await request(`/api/customers/${customerId}`, { method: 'DELETE', token: viewerToken });
  ok('viewer cannot delete a customer', r.status === 403, `status=${r.status}`);

  r = await request('/api/business/modules/toggle', { method: 'POST', token: managerToken, body: { moduleId: 'campaigns', enabled: false } });
  ok('manager cannot toggle modules', r.status === 403, `status=${r.status}`);

  r = await request('/api/business/invite', { method: 'POST', token: managerToken, body: { email: `mgr_invite_${stamp}@example.test`, role: 'viewer' } });
  ok('manager cannot invite team members', r.status === 403, `status=${r.status}`);

  r = await request('/api/dashboard/insights', { token: managerToken });
  ok('manager cannot read admin insights', r.status === 403, `status=${r.status}`);

  r = await request('/api/notes', { method: 'POST', token: viewerToken, body: { content: 'Viewer note', relatedDeal: dealMain?._id } });
  ok('viewer can post an internal note', r.status === 201, r.body?.message);
  const viewerNoteId = r.body?.note?._id;

  r = await request(`/api/notes/${adminNoteId}`, { method: 'DELETE', token: viewerToken });
  ok('viewer cannot delete someone else note', r.status === 403, `status=${r.status}`);

  r = await request(`/api/notes/${viewerNoteId}`, { method: 'DELETE', token: viewerToken });
  ok('viewer can delete their own note', r.status === 200, r.body?.message);

  r = await request('/api/campaigns', { method: 'POST', token: managerToken, body: { name: `Manager Campaign ${stamp}`, message: 'hi', segmentRules: {} } });
  ok('manager can create a campaign', r.status === 201);
  const managerCampaignId = r.body?.campaign?._id;

  r = await request(`/api/campaigns/${managerCampaignId}`, { method: 'DELETE', token: managerToken });
  ok('manager cannot delete a campaign', r.status === 403, `status=${r.status}`);

  r = await request(`/api/campaigns/${managerCampaignId}`, { method: 'DELETE', token: adminToken });
  ok('admin can delete the manager campaign', r.status === 200);

  // Team role / status / removal
  r = await request(`/api/business/team/${viewerId}/role`, { method: 'PUT', token: adminToken, body: { role: 'manager' } });
  ok('PUT /api/business/team/:userId/role', r.status === 200, r.body?.message);

  r = await request(`/api/business/team/${viewerId}/role`, { method: 'PUT', token: adminToken, body: { role: 'viewer' } });
  ok('role can be restored', r.status === 200, r.body?.message);

  r = await request(`/api/business/team/${viewerId}/status`, { method: 'PUT', token: adminToken, body: { status: 'suspended' } });
  ok('PUT /api/business/team/:userId/status', r.status === 200, r.body?.message);

  r = await request('/auth/me', { token: viewerToken });
  ok('suspended user is blocked on /auth/me', r.status === 403, `status=${r.status}`);

  r = await request(`/api/business/team/${viewerId}/status`, { method: 'PUT', token: adminToken, body: { status: 'active' } });
  ok('viewer can be reactivated', r.status === 200, r.body?.message);

  r = await request('/auth/me', { token: viewerToken });
  ok('reactivated viewer can read /auth/me', r.status === 200, `status=${r.status}`);

  r = await request(`/api/business/team/${managerId}`, { method: 'DELETE', token: adminToken });
  ok('DELETE /api/business/team/:userId removes the manager', r.status === 200, r.body?.message);

  r = await request('/auth/me', { token: managerToken });
  ok('removed manager is locked out', r.status === 403, `status=${r.status}`);

  // =========================================================================
  // 17. Tenant isolation (second workspace)
  // =========================================================================
  const tenantB = await request('/auth/register', {
    method: 'POST',
    body: { email: tenantBEmail, password: PASSWORD, companyName: 'API Regression Tenant B' },
  });
  ok('register a second tenant', tenantB.status === 201 && !!tenantB.body?.accessToken);
  tenantBToken = tenantB.body?.accessToken || '';
  tenantBBusinessId = tenantB.body?.business?.id || '';
  tenantBAdminId = tenantB.body?.user?.id || '';

  r = await request('/api/customers', { method: 'POST', token: tenantBToken, body: { name: 'Tenant B Contact', email: `b_${stamp}@example.test` } });
  ok('tenant B can create its own contact', r.status === 201);

  r = await request(`/api/deals/${dealMain?._id}`, { method: 'PUT', token: tenantBToken, body: { value: 1 } });
  ok('tenant B cannot update tenant A deal', r.status === 404, `status=${r.status}`);

  r = await request(`/api/customers/${customerId}`, { method: 'DELETE', token: tenantBToken });
  ok('tenant B cannot delete tenant A contact', r.status === 404, `status=${r.status}`);

  r = await request('/api/deals', { token: tenantBToken });
  ok('tenant B sees only its own (empty) deals', r.status === 200 && r.body?.deals?.length === 0, `deals=${r.body?.deals?.length}`);

  r = await request('/api/search?q=Regression', { token: tenantBToken });
  ok('tenant B search does not leak tenant A records', r.status === 200 && r.body?.total === 0, `total=${r.body?.total}`);

  r = await request('/api/audit', { token: tenantBToken });
  ok(
    'tenant B audit log only contains tenant B records',
    r.status === 200 &&
      Array.isArray(r.body?.entries) &&
      r.body.entries.length >= 1 &&
      !r.body.entries.some((entry) => String(entry.entityId) === String(customerId) || String(entry.entityId) === String(dealMain?._id)),
    `entries=${r.body?.entries?.length}`
  );

  // =========================================================================
  // 18. Platform console: cross-tenant provisioning and lifecycle
  // =========================================================================
  r = await request('/api/platform/stats', { token: adminToken });
  ok('tenant admin cannot read platform stats', r.status === 403, `status=${r.status}`);

  r = await request('/api/platform/stats', { token: platformToken });
  ok(
    'GET /api/platform/stats',
    r.status === 200 && r.body?.stats?.totalBusinesses >= 2 && typeof r.body?.stats?.totalRevenue === 'number',
    `businesses=${r.body?.stats?.totalBusinesses} users=${r.body?.stats?.totalUsers}`
  );

  r = await request('/api/platform/modules', { token: platformToken });
  ok(
    'GET /api/platform/modules returns the module catalog',
    r.status === 200 && r.body?.modules?.some((module) => module.id === 'sales_pipeline'),
    `modules=${r.body?.modules?.length}`
  );

  r = await request('/api/platform/businesses?search=API%20Regression', { token: platformToken });
  ok(
    'GET /api/platform/businesses',
    r.status === 200 && r.body?.businesses?.some((biz) => biz.name === 'API Regression Co'),
    `count=${r.body?.businesses?.length}`
  );

  r = await request('/api/platform/businesses', {
    method: 'POST',
    token: platformToken,
    body: {
      companyName: 'Platform Provisioned Co',
      adminEmail: provisionedAdminEmail,
      adminPassword: 'short',
    },
  });
  ok('platform provisioning rejects a short admin password', r.status === 400, r.body?.message);

  r = await request('/api/platform/businesses', {
    method: 'POST',
    token: platformToken,
    body: {
      companyName: 'Platform Provisioned Co',
      industry: 'Software',
      currency: 'USD',
      plan: 'professional',
      enabledModules: ['sales_pipeline', 'tasks'],
      adminName: 'Provisioned Admin',
      adminEmail: provisionedAdminEmail,
      adminPassword: PASSWORD,
    },
  });
  ok(
    'POST /api/platform/businesses provisions a workspace and its admin',
    r.status === 201 && !!r.body?.business?.id && r.body?.admin?.email === provisionedAdminEmail,
    r.body?.message
  );
  platformBusinessId = r.body?.business?.id || '';
  provisionedAdminId = r.body?.admin?.id || '';

  r = await request('/auth/login', {
    method: 'POST',
    body: { email: provisionedAdminEmail, password: PASSWORD },
  });
  ok(
    'provisioned workspace admin can log in',
    r.status === 200 && r.body?.user?.businessId === platformBusinessId,
    r.body?.message
  );
  const provisionedToken = r.body?.accessToken || '';

  r = await request(`/api/platform/businesses/${platformBusinessId}`, { token: platformToken });
  ok(
    'GET /api/platform/businesses/:id',
    r.status === 200 && r.body?.business?.name === 'Platform Provisioned Co' && r.body?.users?.length === 1,
    `users=${r.body?.users?.length}`
  );

  r = await request(`/api/platform/businesses/${platformBusinessId}`, {
    method: 'PATCH',
    token: platformToken,
    body: { plan: 'enterprise' },
  });
  ok('PATCH /api/platform/businesses/:id updates the plan', r.status === 200 && r.body?.business?.plan === 'enterprise', r.body?.message);

  r = await request(`/api/platform/businesses/${platformBusinessId}/suspend`, {
    method: 'POST',
    token: platformToken,
    body: { reason: 'Regression lifecycle check' },
  });
  ok('platform suspends a workspace', r.status === 200 && r.body?.business?.status === 'suspended', r.body?.message);

  r = await request('/auth/login', {
    method: 'POST',
    body: { email: provisionedAdminEmail, password: PASSWORD },
  });
  ok('a suspended workspace blocks new logins', r.status === 403, `status=${r.status}`);

  r = await request('/auth/me', { token: provisionedToken });
  ok('a suspended workspace blocks existing sessions', r.status === 403, `status=${r.status}`);

  r = await request(`/api/platform/businesses/${platformBusinessId}/activate`, {
    method: 'POST',
    token: platformToken,
    body: {},
  });
  ok('platform reactivates a workspace', r.status === 200 && r.body?.business?.status === 'active', r.body?.message);

  r = await request('/auth/login', {
    method: 'POST',
    body: { email: provisionedAdminEmail, password: PASSWORD },
  });
  ok('a reactivated workspace accepts logins again', r.status === 200, `status=${r.status}`);

  r = await request(`/api/platform/businesses/${platformBusinessId}`, {
    method: 'DELETE',
    token: platformToken,
  });
  ok('DELETE /api/platform/businesses/:id removes the tenant', r.status === 200, r.body?.message);

  r = await request('/auth/login', {
    method: 'POST',
    body: { email: provisionedAdminEmail, password: PASSWORD },
  });
  ok('users of a deleted workspace cannot log in', r.status === 401, `status=${r.status}`);
  platformBusinessId = '';
  provisionedAdminId = '';

  // =========================================================================
  // 19. AI routes: validation hard, provider calls soft
  // =========================================================================
  r = await request('/api/ai/segment', { method: 'POST', body: { prompt: 'x' } });
  ok('AI segment requires authentication', r.status === 401, `status=${r.status}`);

  r = await request('/api/ai/segment', { method: 'POST', token: adminToken, body: {} });
  ok('AI segment requires a prompt', r.status === 400, r.body?.message);

  r = await request('/api/ai/messages', { method: 'POST', token: adminToken, body: {} });
  ok('AI messages requires a context', r.status === 400, r.body?.message);

  r = await request('/api/ai/segment', { method: 'POST', token: adminToken, body: { prompt: 'customers with total spend over 1000' } });
  softOk('AI /api/ai/segment live provider call', r.status, r.body);

  r = await request('/api/dashboard/insights', { token: adminToken });
  softOk('AI /api/dashboard/insights live provider call', r.status, r.body);
} catch (error) {
  failed += 1;
  failures.push('suite crashed');
  console.error('\nSUITE ERROR:', error);
} finally {
  // -------------------------------------------------------------------------
  // Cleanup: remove every record this suite created.
  // -------------------------------------------------------------------------
  try {
    if (businessId) {
      await wipeTenant(businessId, [adminId, managerId, viewerId].filter(Boolean));
    }
    if (tenantBBusinessId) {
      await wipeTenant(tenantBBusinessId, [tenantBAdminId].filter(Boolean));
    }
    if (platformBusinessId) {
      await wipeTenant(platformBusinessId, [provisionedAdminId].filter(Boolean));
    }
    if (platformUserId) {
      await db().collection('users').deleteOne({ _id: new mongoose.Types.ObjectId(platformUserId) });
    }
    await mongoose.disconnect();
  } catch (error) {
    console.error('cleanup warning:', error instanceof Error ? error.message : error);
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failures.length) {
    console.log('Failures:');
    for (const label of failures) console.log(`  - ${label}`);
  }
  if (soft.length) {
    console.log('External AI checks (not counted):');
    for (const item of soft) {
      console.log(`  - ${item.passed ? 'ok' : 'error'} ${item.label} :: http=${item.status}`);
    }
  }
  process.exit(failed > 0 ? 1 : 0);
}
