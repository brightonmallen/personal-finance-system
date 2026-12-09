import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

(() => {
  const byId = (id) => document.getElementById(id);
  const state = { supabase: null, user: null, role: null, accounts: [], merchants: [], budgets: [], transactions: [], bills: [], goals: [], contributions: [], splits: [] };
  const currency = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
  const exactCurrency = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
  const dateFmt = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });
  const startOfMonth = () => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1).toISOString().slice(0, 10); };
  const endOfMonth = () => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth() + 1, 0).toISOString().slice(0, 10); };
  const niceDate = (value) => value ? dateFmt.format(new Date(`${value}T12:00:00`)) : "—";
  const escapeHtml = (s = "") => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const notify = (message, isError = false) => { const n = byId("notice"); n.textContent = message; n.classList.toggle("error-notice", isError); n.classList.remove("hidden"); setTimeout(() => n.classList.add("hidden"), 4000); };
  const fail = (error) => { console.error(error); return error?.message || "Something went wrong. Please try again."; };
  const setConnected = (connected) => { const el = byId("connection-status"); el.innerHTML = `<i></i> ${connected ? "Connected" : "Connection needed"}`; el.classList.toggle("disconnected", !connected); };

  function setupConfig() {
    if (!window.NORTHSTAR_SUPABASE_URL || !window.NORTHSTAR_SUPABASE_ANON_KEY) {
      setConnected(false);
      byId("signin-error").textContent = "This app needs its Supabase project URL and publishable key. Add them to config.js, then refresh.";
      byId("signin-form").addEventListener("submit", (event) => event.preventDefault());
      return false;
    }
    state.supabase = createClient(window.NORTHSTAR_SUPABASE_URL, window.NORTHSTAR_SUPABASE_ANON_KEY);
    return true;
  }

  async function signIn(event) {
    event.preventDefault();
    if (!state.supabase) return;
    const button = byId("signin-form").querySelector("button");
    button.disabled = true; button.textContent = "Signing in…"; byId("signin-error").textContent = "";
    const { data, error } = await state.supabase.auth.signInWithPassword({ email: byId("email").value.trim(), password: byId("password").value });
    button.disabled = false; button.innerHTML = 'Sign in <span aria-hidden="true">→</span>';
    if (error) { byId("signin-error").textContent = "Email or password didn’t match. Check your details and try again."; return; }
    state.user = data.user;
    await enterApp();
  }

  async function enterApp() {
    const { data: profile, error } = await state.supabase.from("app_profiles").select("user_id,role,display_name").eq("user_id", state.user.id).maybeSingle();
    if (error || !profile || !["owner", "summary_viewer"].includes(profile.role)) {
      byId("signin-error").textContent = error ? `Could not load your account role: ${fail(error)}` : "This login does not have an app role yet. Ask the project owner to assign one.";
      await state.supabase.auth.signOut(); state.user = null; return;
    }
    state.role = profile.role;
    byId("signin").classList.add("hidden"); byId("app-shell").classList.remove("hidden");
    const name = profile.display_name || state.user.email.split("@")[0];
    byId("user-label").textContent = name; byId("role-label").textContent = profile.role === "owner" ? "Account owner" : "Summary viewer"; byId("avatar").textContent = name.slice(0, 1).toUpperCase();
    document.querySelectorAll(".owner-only").forEach(el => el.classList.toggle("hidden", state.role !== "owner"));
    byId("owner-dashboard").classList.toggle("hidden", state.role !== "owner"); byId("viewer-dashboard").classList.toggle("hidden", state.role !== "summary_viewer");
    const hour = new Date().getHours(); byId("welcome").textContent = `${hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening"}, ${name.split(" ")[0]}`;
    byId("today-label").textContent = new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric" }).format(new Date()).toUpperCase();
    await loadData();
  }

  async function ownerQuery(table, columns, orderColumn) {
    let query = state.supabase.from(table).select(columns);
    if (orderColumn) query = query.order(orderColumn, { ascending: false });
    const { data, error } = await query;
    if (error) throw error;
    return data || [];
  }

  async function loadData() {
    setConnected(true);
    try {
      if (state.role === "summary_viewer") {
        const { data, error } = await state.supabase.rpc("summary_viewer_dashboard");
        if (error) throw error;
        renderViewer(data || {}); return;
      }
      const [transactions, budgets, bills, goals, accounts, merchants, contributions, splits] = await Promise.all([
        ownerQuery("financial_transaction", "transaction_id,account_id,merchant_id,recurring_rule_id,transaction_date,description,transaction_type,tax_amount,amount,status", "transaction_date"),
        ownerQuery("budget", "budget_id,budget_name,start_date,end_date,category_name,planned_amount", "start_date"),
        ownerQuery("bill", "bill_id,merchant_id,recurring_rule_id,transaction_id,description,due_date,expected_amount,status", "due_date"),
        ownerQuery("savings_goal", "goal_id,goal_name,target_amount,planned_monthly_contribution,target_date,status", "target_date"),
        ownerQuery("account", "account_id,institution_id,account_type_id,account_name,currency,opened_date,is_active"),
        ownerQuery("merchant", "merchant_id,name,merchant_type"),
        ownerQuery("goal_contribution", "contribution_id,goal_id,transfer_id,amount"),
        ownerQuery("transaction_split", "split_id,transaction_id,budget_id,category_name,allocated_amount")
      ]);
      Object.assign(state, { transactions, budgets, bills, goals, accounts, merchants, contributions, splits });
      renderOwner(); populateFormOptions();
    } catch (error) {
      setConnected(false); notify(fail(error), true);
    }
  }

  function currentTransactions() { return state.transactions.filter(t => t.transaction_date >= startOfMonth() && t.transaction_date <= endOfMonth() && t.status === "posted"); }
  function renderOwner() {
    const month = currentTransactions();
    const income = month.filter(t => t.transaction_type === "income").reduce((s, t) => s + Number(t.amount), 0);
    const expenses = month.filter(t => t.transaction_type === "expense").reduce((s, t) => s + Number(t.amount), 0);
    const activeBudgets = state.budgets.filter(b => b.start_date <= endOfMonth() && b.end_date >= startOfMonth());
    const planned = activeBudgets.reduce((s, b) => s + Number(b.planned_amount), 0);
    const saved = state.contributions.reduce((s, c) => s + Number(c.amount), 0);
    const activeGoals = state.goals.filter(g => g.status === "active");
    byId("metric-income").textContent = currency.format(income); byId("metric-spending").textContent = currency.format(expenses); byId("metric-remaining").textContent = currency.format(Math.max(planned - expenses, 0));
    byId("metric-saved").textContent = currency.format(saved); byId("goal-count").textContent = activeGoals.length;
    const categories = new Set(state.splits.filter(s => month.some(t => t.transaction_id === s.transaction_id)).map(s => s.category_name)); byId("spend-categories").textContent = categories.size;
    byId("budget-pace").textContent = planned ? `${Math.round(expenses / planned * 100)}% used` : "No active budget";
    renderCategoryChart(activeBudgets, month); renderBills(); renderTransactions(); renderBudgetCards(month); renderGoalCards(); renderBillTable();
  }

  function renderCategoryChart(budgets, month) {
    const host = byId("category-chart");
    if (!budgets.length) { host.innerHTML = '<div class="empty-state">Create a budget to compare your spending by category.</div>'; return; }
    const actualByBudget = new Map();
    state.splits.forEach(s => { if (month.some(t => t.transaction_id === s.transaction_id)) actualByBudget.set(s.budget_id, (actualByBudget.get(s.budget_id) || 0) + Number(s.allocated_amount)); });
    const rows = budgets.slice(0, 7).map(b => ({ name: b.category_name, planned: Number(b.planned_amount), actual: actualByBudget.get(b.budget_id) || 0 }));
    const max = Math.max(1, ...rows.map(x => Math.max(x.planned, x.actual)));
    host.innerHTML = rows.map(x => `<div class="category-row"><span class="category-name" title="${escapeHtml(x.name)}">${escapeHtml(x.name)}</span><div class="category-track"><div class="category-fill ${x.actual > x.planned ? "over" : ""}" style="width:${Math.max(3, x.actual / max * 100)}%"></div></div><span class="category-total">${currency.format(x.actual)}</span></div>`).join("");
  }

  function merchantName(id) { return state.merchants.find(m => m.merchant_id === id)?.name || "No merchant"; }
  function accountName(id) { return state.accounts.find(a => a.account_id === id)?.account_name || "Account"; }
  function categoryName(transactionId) { return state.splits.find(s => s.transaction_id === transactionId)?.category_name || "Uncategorized"; }
  function transactionRow(t, full = false) {
    const amount = Number(t.amount); const positive = t.transaction_type === "income";
    return `<tr><td><div class="transaction-name"><span class="transaction-dot">${positive ? "↙" : "↗"}</span><span><strong>${escapeHtml(t.description)}</strong><small>${escapeHtml(merchantName(t.merchant_id))}</small></span></div></td><td>${escapeHtml(categoryName(t.transaction_id))}</td><td>${escapeHtml(accountName(t.account_id))}</td><td>${niceDate(t.transaction_date)}</td>${full ? `<td><span class="pill ${t.status === "pending" ? "pending" : ""}">${escapeHtml(t.status)}</span></td>` : ""}<td class="right ${positive ? "amount-positive" : "amount-negative"}">${positive ? "+" : "−"}${exactCurrency.format(amount)}</td></tr>`;
  }
  function renderTransactions() {
    const sorted = [...state.transactions].sort((a, b) => b.transaction_date.localeCompare(a.transaction_date));
    const recent = sorted.slice(0, 5); byId("recent-rows").innerHTML = recent.length ? recent.map(t => transactionRow(t)).join("") : '<tr><td colspan="5" class="table-empty">No transactions yet.</td></tr>';
    filterTransactions();
  }
  function filterTransactions() {
    const q = (byId("transaction-search")?.value || "").toLowerCase(); const type = byId("type-filter")?.value || "all";
    const filtered = [...state.transactions].sort((a,b) => b.transaction_date.localeCompare(a.transaction_date)).filter(t => (type === "all" || t.transaction_type === type) && `${t.description} ${merchantName(t.merchant_id)} ${categoryName(t.transaction_id)}`.toLowerCase().includes(q));
    byId("transactions-rows").innerHTML = filtered.length ? filtered.map(t => transactionRow(t, true)).join("") : '<tr><td colspan="6" class="table-empty">No matching transactions.</td></tr>';
  }
  function renderBills() {
    const upcoming = state.bills.filter(b => b.status !== "paid" && b.status !== "cancelled" && b.due_date >= new Date().toISOString().slice(0,10)).sort((a,b) => a.due_date.localeCompare(b.due_date)).slice(0,4);
    byId("upcoming-bills").innerHTML = upcoming.length ? upcoming.map(b => `<div class="bill-row"><div class="bill-date"><strong>${new Date(`${b.due_date}T12:00:00`).getDate()}</strong>${new Intl.DateTimeFormat("en-US",{month:"short"}).format(new Date(`${b.due_date}T12:00:00`))}</div><div class="bill-meta"><strong>${escapeHtml(merchantName(b.merchant_id))}</strong><small>${escapeHtml(b.description)}</small></div><span class="bill-amount">${currency.format(Number(b.expected_amount))}</span></div>`).join("") : '<div class="empty-state">No upcoming bills. You’re all caught up.</div>';
  }
  function renderBudgetCards(month) {
    const budgets = state.budgets.filter(b => b.start_date <= endOfMonth() && b.end_date >= startOfMonth());
    const actualByBudget = new Map();
    state.splits.forEach(s => { if (month.some(t => t.transaction_id === s.transaction_id)) actualByBudget.set(s.budget_id, (actualByBudget.get(s.budget_id) || 0) + Number(s.allocated_amount)); });
    byId("budget-cards").innerHTML = budgets.length ? budgets.map(b => { const actual = actualByBudget.get(b.budget_id) || 0, planned = Number(b.planned_amount), pct = planned ? Math.round(actual / planned * 100) : 0; return `<article class="panel budget-card"><div class="budget-card-top"><h3>${escapeHtml(b.category_name)}</h3><span class="budget-percent">${pct}% used</span></div><div class="budget-amounts"><strong>${currency.format(actual)}</strong><span>of ${currency.format(planned)}</span></div><div class="progress-track"><div class="progress-bar ${pct > 100 ? "over" : ""}" style="width:${Math.min(pct,100)}%"></div></div><div class="budget-note">${pct > 100 ? `Over by ${currency.format(actual - planned)}` : `${currency.format(planned - actual)} remaining`} · ${niceDate(b.start_date)} – ${niceDate(b.end_date)}</div></article>`; }).join("") : '<article class="panel empty-state">No current budgets found.</article>';
  }
  function renderBillTable() {
    const bills = [...state.bills].sort((a,b) => a.due_date.localeCompare(b.due_date));
    byId("bill-rows").innerHTML = bills.length ? bills.map(b => `<tr><td>${escapeHtml(merchantName(b.merchant_id))}</td><td>${escapeHtml(b.description)}</td><td>${niceDate(b.due_date)}</td><td><span class="pill ${b.status === "overdue" ? "pending" : ""}">${escapeHtml(b.status)}</span></td><td class="right">${exactCurrency.format(Number(b.expected_amount))}</td></tr>`).join("") : '<tr><td colspan="5" class="table-empty">No bills found.</td></tr>';
  }
  function renderGoalCards() {
    byId("goal-cards").innerHTML = state.goals.length ? state.goals.map(g => { const total = state.contributions.filter(c => c.goal_id === g.goal_id).reduce((s,c) => s + Number(c.amount),0); const pct = Math.min(Math.round(total / Number(g.target_amount) * 100),100); return `<article class="panel goal-card"><div class="goal-card-top"><div><h3>${escapeHtml(g.goal_name)}</h3><div class="goal-target">Target ${exactCurrency.format(Number(g.target_amount))}</div></div><span class="goal-glyph">◎</span></div><div class="goal-figures"><strong>${exactCurrency.format(total)}</strong> saved · ${pct}%</div><div class="progress-track"><div class="progress-bar" style="width:${pct}%"></div></div><div class="goal-date">${g.target_date ? `Target date · ${niceDate(g.target_date)}` : "No target date"} · ${escapeHtml(g.status)}</div></article>`; }).join("") : '<article class="panel empty-state">No savings goals yet.</article>';
  }

  function renderViewer(summary) {
    byId("overview-subtitle").textContent = "A privacy-safe view of overall progress.";
    byId("viewer-budget-health").textContent = summary.budget_health ?? "—";
    byId("viewer-savings").textContent = summary.savings_momentum ?? "—";
    byId("viewer-bills").textContent = summary.upcoming_obligations ?? "—";
    const rows = Array.isArray(summary.progress) ? summary.progress : [];
    byId("viewer-progress").innerHTML = rows.length ? rows.map(r => `<div class="progress-item"><span>${escapeHtml(r.label)}</span><strong>${escapeHtml(r.value)}</strong></div>`).join("") : '<div class="empty-state">No summary indicators are available yet.</div>';
  }

  function populateFormOptions() {
    byId("account-select").innerHTML = '<option value="">Choose account</option>' + state.accounts.filter(a => a.is_active).map(a => `<option value="${a.account_id}">${escapeHtml(a.account_name)}</option>`).join("");
    byId("merchant-select").innerHTML = '<option value="">No merchant</option>' + state.merchants.map(m => `<option value="${m.merchant_id}">${escapeHtml(m.name)}</option>`).join("");
    const valid = state.budgets.filter(b => b.start_date <= endOfMonth() && b.end_date >= startOfMonth());
    byId("budget-select").innerHTML = '<option value="">Uncategorized</option>' + valid.map(b => `<option value="${b.budget_id}" data-category="${escapeHtml(b.category_name)}">${escapeHtml(b.category_name)} · ${escapeHtml(b.budget_name)}</option>`).join("");
  }
  function openTransaction() { if (!state.accounts.length) { notify("Add an account record in your database before logging a transaction.", true); return; } byId("transaction-form").reset(); byId("transaction-form").elements.transaction_date.value = new Date().toISOString().slice(0,10); byId("form-error").textContent = ""; byId("transaction-dialog").showModal(); }
  async function saveTransaction(event) {
    event.preventDefault();
    const form = event.currentTarget; const fd = new FormData(form); const amount = Number(fd.get("amount")); const data = { account_id: Number(fd.get("account_id")), merchant_id: fd.get("merchant_id") ? Number(fd.get("merchant_id")) : null, transaction_date: fd.get("transaction_date"), description: fd.get("description").trim(), transaction_type: fd.get("transaction_type"), tax_amount: 0, amount, status: fd.get("status") };
    const submit = form.querySelector('button[type="submit"]'); submit.disabled = true; submit.textContent = "Saving…"; byId("form-error").textContent = "";
    try {
      const { data: inserted, error } = await state.supabase.from("financial_transaction").insert(data).select("transaction_id").single();
      if (error) throw error;
      const budgetId = fd.get("budget_id"); const selectedBudget = state.budgets.find(b => String(b.budget_id) === String(budgetId));
      if (budgetId && selectedBudget && data.transaction_type === "expense") {
        const { error: splitError } = await state.supabase.from("transaction_split").insert({ transaction_id: inserted.transaction_id, budget_id: selectedBudget.budget_id, category_name: selectedBudget.category_name, allocated_amount: amount });
        if (splitError) throw new Error(`Transaction saved, but its category could not be assigned: ${splitError.message}`);
      }
      byId("transaction-dialog").close(); notify("Transaction saved."); await loadData();
    } catch (error) { byId("form-error").textContent = fail(error); }
    finally { submit.disabled = false; submit.innerHTML = 'Save transaction <span>→</span>'; }
  }

  function navigate(view) {
    if (state.role === "summary_viewer" && view !== "overview") return;
    document.querySelectorAll(".view").forEach(el => el.classList.toggle("active", el.id === `view-${view}`));
    document.querySelectorAll(".nav-item").forEach(el => el.classList.toggle("active", el.dataset.view === view));
    byId("crumb").textContent = ({ overview: "Overview", transactions: "Transactions", budgets: "Budgets", bills: "Bills & recurring", goals: "Savings goals" })[view] || "Overview";
  }
  function bindEvents() {
    byId("signin-form").addEventListener("submit", signIn);
    byId("signout").addEventListener("click", async () => { await state.supabase.auth.signOut(); state.user = null; state.role = null; byId("app-shell").classList.add("hidden"); byId("signin").classList.remove("hidden"); byId("signin-form").reset(); });
    document.querySelectorAll(".nav-item").forEach(b => b.addEventListener("click", () => navigate(b.dataset.view)));
    document.querySelectorAll("[data-go]").forEach(b => b.addEventListener("click", () => navigate(b.dataset.go)));
    ["new-transaction", "new-transaction-2"].forEach(id => byId(id).addEventListener("click", openTransaction));
    byId("transaction-form").addEventListener("submit", saveTransaction);
    document.querySelectorAll(".close-dialog").forEach(b => b.addEventListener("click", () => byId("transaction-dialog").close()));
    byId("transaction-search").addEventListener("input", filterTransactions); byId("type-filter").addEventListener("change", filterTransactions);
  }
  if (setupConfig()) {
    bindEvents();
    state.supabase.auth.getSession().then(({ data }) => { if (data.session) { state.user = data.session.user; enterApp(); } });
    state.supabase.auth.onAuthStateChange((_event, session) => { if (!session && state.user) { state.user = null; state.role = null; byId("app-shell").classList.add("hidden"); byId("signin").classList.remove("hidden"); } });
  }
})();
