/**
 * 春天香坊 CRM - Cloudflare Worker
 *
 * Environment Variables（在 Cloudflare Dashboard → Settings → Variables 设置）：
 * AIRTABLE_TOKEN                 = <在 Cloudflare 填写，不要放在代码里>
 * AIRTABLE_BASE_ID               = appquUy6xVDZpNhm6
 * AIRTABLE_MEMBERS_TABLE_ID      = tblXiaalkonQSSuYr
 * AIRTABLE_TRANSACTIONS_TABLE_ID = tblDq7VGa1ZkhNhqC
 * AIRTABLE_RESERVATIONS_TABLE_ID = tblUVkdDMlXxfkIBo
 *
 * Members 表字段 ID：
 * fld2jAvaSaBT5xESB = 姓名
 * fldTBsDAFYjUoQ658 = 电话号码
 * fldT8uRvqHrQj2VuY = 累计消费 RM
 * fldXO8U1j6MNFwbCC = 到访次数
 * fldMOidZKw7GW3wbr = 最近购买 (YYYY-MM-DD)
 * fld3p3BCN9x5hDMm5 = 首次购买 (YYYY-MM-DD)
 * fldrEPhRy9roKlOmV = 备注
 * fldtUmSPBcG5bvRAX = WhatsApp 状态 (singleSelect)
 * fldPRZwng688Pl7Vy = 客户用途 (multipleSelects)
 * fldPYBZgRSfflfe8U = 产品兴趣 (multipleSelects)
 */

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type'
};

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { headers: CORS });
    }

    const path = new URL(request.url).pathname;
    const method = request.method;

    try {
      if (path === '/api/dashboard'          && method === 'GET')  return handleDashboard(request, env);
      if (path === '/api/members/search'     && method === 'GET')  return handleSearch(request, env);
      if (path === '/api/members/history'    && method === 'GET')  return handleHistory(request, env);
      if (path === '/api/members/update'     && method === 'POST') return handleUpdate(request, env);
      if (path === '/api/members/create'     && method === 'POST') return handleCreate(request, env);
      if (path === '/api/reservations/create'&& method === 'POST') return handleReservation(request, env);
      return ok({ error: 'Not found' }, 404);
    } catch (e) {
      return ok({ error: e.message }, 500);
    }
  }
};

// ===== DASHBOARD =====
async function handleDashboard(request, env) {
  const data = await at(env, 'GET', env.AIRTABLE_MEMBERS_TABLE_ID);
  const members = data.records || [];
  const today = new Date();
  const sixMonthsAgo = new Date();
  sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6);

  const repurchaseList = [];
  const sleepingList = [];

  members.forEach(m => {
    const f = m.cellValuesByFieldId || {};
    const lastStr      = f['fldMOidZKw7GW3wbr'];
    const totalSpending= f['fldT8uRvqHrQj2VuY'] || 0;
    const name         = f['fld2jAvaSaBT5xESB'];
    const phone        = f['fldTBsDAFYjUoQ658'];
    if (!lastStr) return;

    const lastDate  = new Date(lastStr);
    const days      = Math.floor((today - lastDate) / 86400000);
    const isRecent  = lastDate >= sixMonthsAgo;

    if (days >= 60 && days < 90 && isRecent && totalSpending >= 100) {
      repurchaseList.push({ id: m.id, name, phone, daysSincePurchase: days, totalSpending });
    } else if (days >= 90 && totalSpending > 0) {
      sleepingList.push({ id: m.id, name, phone, daysSincePurchase: days, totalSpending });
    }
  });

  repurchaseList.sort((a,b) => a.daysSincePurchase - b.daysSincePurchase);
  sleepingList.sort((a,b) => a.daysSincePurchase - b.daysSincePurchase);

  return ok({
    repurchaseCount: repurchaseList.length,
    sleepingCount:   sleepingList.length,
    repurchaseList:  repurchaseList.slice(0, 50),
    sleepingList:    sleepingList.slice(0, 50),
  });
}

// ===== SEARCH =====
async function handleSearch(request, env) {
  const q = new URL(request.url).searchParams.get('q') || '';
  if (!q.trim()) return ok({ results: [] });

  const formula = `OR(SEARCH("${q}",{姓名}),SEARCH("${q}",{电话号码}))`;
  const data = await at(env, 'GET', env.AIRTABLE_MEMBERS_TABLE_ID, null, `filterByFormula=${encodeURIComponent(formula)}&maxRecords=10`);

  const results = (data.records || []).map(r => {
    const f = r.cellValuesByFieldId || {};
    return {
      id:           r.id,
      name:         f['fld2jAvaSaBT5xESB'],
      phone:        f['fldTBsDAFYjUoQ658'],
      totalSpending:f['fldT8uRvqHrQj2VuY'] || 0,
      visits:       f['fldXO8U1j6MNFwbCC'] || 0,
      lastPurchase: f['fldMOidZKw7GW3wbr'] || '',
    };
  });

  return ok({ results });
}

// ===== HISTORY =====
async function handleHistory(request, env) {
  const phone = new URL(request.url).searchParams.get('phone') || '';
  if (!phone) return ok({ records: [] });

  const formula = `SEARCH("${phone}",{客户电话})`;
  const data = await at(env, 'GET', env.AIRTABLE_TRANSACTIONS_TABLE_ID, null,
    `filterByFormula=${encodeURIComponent(formula)}&maxRecords=20&sort[0][field]=交易日期&sort[0][direction]=desc`);

  const records = (data.records || []).map(r => ({
    date:    r.fields['交易日期'] ? r.fields['交易日期'].split('T')[0] : '-',
    amount:  r.fields['消费金额 (RM)'] ? parseFloat(r.fields['消费金额 (RM)']).toFixed(0) : null,
    product: r.fields['购买产品'] || '-',
  }));

  return ok({ records });
}

// ===== UPDATE =====
async function handleUpdate(request, env) {
  const { recordId, updates } = await request.json();
  const today = new Date().toISOString().split('T')[0];

  const fields = {
    'fldMOidZKw7GW3wbr': today, // 最近购买
  };

  if (updates.note)                         fields['fldrEPhRy9roKlOmV'] = `[${today}] ${updates.note}`;
  if (updates.waStatus)                     fields['fldtUmSPBcG5bvRAX'] = updates.waStatus;
  if (updates.purpose?.length)              fields['fldPRZwng688Pl7Vy']  = updates.purpose;
  if (updates.interest?.length)             fields['fldPYBZgRSfflfe8U']  = updates.interest;
  if (updates.phone)                        fields['fldTBsDAFYjUoQ658']  = updates.phone;

  await at(env, 'PATCH', env.AIRTABLE_MEMBERS_TABLE_ID, { fields }, null, recordId);
  return ok({ success: true });
}

// ===== CREATE MEMBER =====
async function handleCreate(request, env) {
  const { name, phone, note, waStatus, purpose, interest } = await request.json();
  const today = new Date().toISOString().split('T')[0];

  const fields = {
    'fld2jAvaSaBT5xESB': name,
    'fldTBsDAFYjUoQ658': phone,
    'fld3p3BCN9x5hDMm5': today, // 首次购买
    'fldMOidZKw7GW3wbr': today, // 最近购买
  };

  if (note)            fields['fldrEPhRy9roKlOmV'] = note;
  if (waStatus)        fields['fldtUmSPBcG5bvRAX'] = waStatus;
  if (purpose?.length) fields['fldPRZwng688Pl7Vy']  = purpose;
  if (interest?.length)fields['fldPYBZgRSfflfe8U']  = interest;

  await at(env, 'POST', env.AIRTABLE_MEMBERS_TABLE_ID, { records: [{ fields }] });
  return ok({ success: true });
}

// ===== RESERVATION =====
async function handleReservation(request, env) {
  const { name, phone, products, note, dueDate, status } = await request.json();

  const fields = {
    '客户姓名':   name,
    '客户电话':   phone || '',
    '预订产品备注': (products || []).join('\n'),
    '备注':       note || '',
    '跟进状态':   status || '待跟进',
    '预订日期':   new Date().toISOString(),
  };
  if (dueDate) fields['预计到货日期'] = dueDate;

  await at(env, 'POST', env.AIRTABLE_RESERVATIONS_TABLE_ID, { records: [{ fields }] });
  return ok({ success: true });
}

// ===== AIRTABLE HELPER =====
async function at(env, method, tableId, body = null, qs = null, recordId = null) {
  let url = `https://api.airtable.com/v0/${env.AIRTABLE_BASE_ID}/${tableId}`;
  if (recordId) url += `/${recordId}`;
  if (qs) url += `?${qs}`;

  const opts = {
    method,
    headers: { 'Authorization': `Bearer ${env.AIRTABLE_TOKEN}`, 'Content-Type': 'application/json' }
  };
  if (body) opts.body = JSON.stringify(body);

  const res = await fetch(url, opts);
  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`Airtable ${res.status}: ${txt.slice(0, 200)}`);
  }
  return res.json();
}

function ok(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...CORS }
  });
}
