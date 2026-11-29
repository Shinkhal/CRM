import { useCallback, useEffect, useMemo, useState } from 'react';
import api from '../api/axios.js';
import { useAuth } from '../context/authContext.js';
import { toast } from 'react-toastify';
import {
  Building2,
  Users,
  DollarSign,
  Search,
  Plus,
  RefreshCw,
  LogOut,
  ShieldCheck,
  PauseCircle,
  PlayCircle,
  Trash2,
  X,
  Save,
  Loader2,
  AlertTriangle,
  Layers,
} from 'lucide-react';

const PLANS = ['starter', 'professional', 'enterprise'];
const STATUSES = ['active', 'suspended', 'archived'];

const DEFAULT_MODULE_OPTIONS = [
  { id: 'sales_pipeline', label: 'Sales Pipeline & Deals' },
  { id: 'organizations', label: 'B2B Organizations' },
  { id: 'campaigns', label: 'Marketing Campaigns' },
  { id: 'orders', label: 'Orders & Revenue' },
  { id: 'ai_insights', label: 'AI Insights' },
  { id: 'tasks', label: 'Tasks & Workflows' },
];

const emptyCreateForm = {
  companyName: '',
  industry: '',
  currency: 'INR',
  plan: 'starter',
  adminName: '',
  adminEmail: '',
  adminPassword: '',
  enabledModules: ['sales_pipeline', 'tasks'],
};

const formatMoney = (value) => {
  const amount = Number(value) || 0;
  if (amount >= 1_000_000) return `$${(amount / 1_000_000).toFixed(1)}M`;
  if (amount >= 1_000) return `$${(amount / 1_000).toFixed(1)}K`;
  return `$${amount.toFixed(0)}`;
};

const formatDate = (value) => {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
};

const StatCard = ({ label, value, icon, accent = 'text-slate-900' }) => {
  const Icon = icon;
  return (
    <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
          {label}
        </span>
        <Icon className={`w-4 h-4 ${accent}`} />
      </div>
      <div className={`mt-3 text-2xl font-extrabold tracking-tight ${accent}`}>{value}</div>
    </div>
  );
};

const StatusBadge = ({ status }) => {
  const styles = {
    active: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    suspended: 'bg-amber-50 text-amber-700 border-amber-200',
    archived: 'bg-slate-100 text-slate-600 border-slate-200',
  };
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
        styles[status] || styles.archived
      }`}
    >
      {status}
    </span>
  );
};

const PlatformAdmin = () => {
  const { logout } = useAuth();

  const [stats, setStats] = useState(null);
  const [businesses, setBusinesses] = useState([]);
  const [moduleOptions, setModuleOptions] = useState(DEFAULT_MODULE_OPTIONS);
  const [pagination, setPagination] = useState({ page: 1, totalPages: 1, total: 0 });
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [page, setPage] = useState(1);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const [createOpen, setCreateOpen] = useState(false);
  const [createForm, setCreateForm] = useState(emptyCreateForm);
  const [creating, setCreating] = useState(false);

  const [editing, setEditing] = useState(null);
  const [editForm, setEditForm] = useState({ plan: 'starter', status: 'active', enabledModules: [] });
  const [savingEdit, setSavingEdit] = useState(false);

  const [deleting, setDeleting] = useState(null);
  const [deleteConfirm, setDeleteConfirm] = useState('');
  const [deletingBusy, setDeletingBusy] = useState(false);

  const loadStats = useCallback(async () => {
    const res = await api.get('/platform/stats');
    setStats(res.data?.stats || null);
  }, []);

  const loadBusinesses = useCallback(async () => {
    const params = { page, limit: 10 };
    if (search.trim()) params.search = search.trim();
    if (statusFilter) params.status = statusFilter;
    const res = await api.get('/platform/businesses', { params });
    setBusinesses(res.data?.businesses || []);
    setPagination(res.data?.pagination || { page: 1, totalPages: 1, total: 0 });
  }, [page, search, statusFilter]);

  const loadAll = useCallback(
    async (showSpinner = false) => {
      if (showSpinner) setRefreshing(true);
      try {
        setError('');
        await Promise.all([loadStats(), loadBusinesses()]);
      } catch (err) {
        console.error('Platform console load failed:', err);
        setError(
          err.response?.data?.message ||
            'Unable to load the platform console. Please sign in again.'
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [loadStats, loadBusinesses]
  );

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    let mounted = true;
    api
      .get('/platform/modules')
      .then((res) => {
        const modules = res.data?.modules;
        if (!mounted || !Array.isArray(modules) || modules.length === 0) return;
        setModuleOptions(
          modules.map((module) => ({
            id: module.id,
            label: module.name || module.id,
          }))
        );
      })
      .catch(() => {
        // The fallback list keeps the console usable if the catalog call fails.
      });
    return () => {
      mounted = false;
    };
  }, []);

  // Debounce the search so typing does not fire one request per keystroke.
  useEffect(() => {
    const handle = setTimeout(() => {
      setSearch(searchInput.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(handle);
  }, [searchInput]);

  const openEdit = (business) => {
    setEditing(business);
    setEditForm({
      name: business.name,
      industry: business.industry || '',
      plan: business.plan || 'starter',
      status: business.status || 'active',
      enabledModules: business.enabledModules || [],
      suspensionReason: business.suspensionReason || '',
    });
  };

  const toggleModule = (moduleId) => {
    setCreateForm((prev) => ({
      ...prev,
      enabledModules: prev.enabledModules.includes(moduleId)
        ? prev.enabledModules.filter((id) => id !== moduleId)
        : [...prev.enabledModules, moduleId],
    }));
  };

  const toggleEditModule = (moduleId) => {
    setEditForm((prev) => ({
      ...prev,
      enabledModules: prev.enabledModules.includes(moduleId)
        ? prev.enabledModules.filter((id) => id !== moduleId)
        : [...prev.enabledModules, moduleId],
    }));
  };

  const handleCreate = async (event) => {
    event.preventDefault();
    setCreating(true);
    try {
      const res = await api.post('/platform/businesses', createForm);
      toast.success(`Workspace “${res.data?.business?.name}” created`);
      setCreateOpen(false);
      setCreateForm(emptyCreateForm);
      setPage(1);
      await loadAll();
    } catch (err) {
      console.error('Create workspace failed:', err);
      toast.error(err.response?.data?.message || 'Could not create the workspace');
    } finally {
      setCreating(false);
    }
  };

  const handleSaveEdit = async (event) => {
    event.preventDefault();
    if (!editing) return;
    setSavingEdit(true);
    try {
      await api.patch(`/platform/businesses/${editing._id}`, editForm);
      toast.success('Workspace updated');
      setEditing(null);
      await loadAll();
    } catch (err) {
      console.error('Update workspace failed:', err);
      toast.error(err.response?.data?.message || 'Could not update the workspace');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleSuspend = async (business) => {
    const reason = window.prompt(
      `Reason for suspending “${business.name}”? (optional)`,
      'Payment overdue'
    );
    if (reason === null) return;
    try {
      await api.post(`/platform/businesses/${business._id}/suspend`, { reason });
      toast.success('Workspace suspended');
      await loadAll();
    } catch (err) {
      console.error('Suspend failed:', err);
      toast.error(err.response?.data?.message || 'Could not suspend the workspace');
    }
  };

  const handleActivate = async (business) => {
    try {
      await api.post(`/platform/businesses/${business._id}/activate`, {});
      toast.success('Workspace activated');
      await loadAll();
    } catch (err) {
      console.error('Activate failed:', err);
      toast.error(err.response?.data?.message || 'Could not activate the workspace');
    }
  };

  const handleDelete = async () => {
    if (!deleting || deleteConfirm !== deleting.name) return;
    setDeletingBusy(true);
    try {
      await api.delete(`/platform/businesses/${deleting._id}`);
      toast.success('Workspace and its data were deleted');
      setDeleting(null);
      setDeleteConfirm('');
      await loadAll();
    } catch (err) {
      console.error('Delete failed:', err);
      toast.error(err.response?.data?.message || 'Could not delete the workspace');
    } finally {
      setDeletingBusy(false);
    }
  };

  const totals = useMemo(
    () => [
      { label: 'Workspaces', value: stats?.totalBusinesses ?? 0, icon: Layers, accent: 'text-slate-900' },
      { label: 'Active', value: stats?.activeBusinesses ?? 0, icon: ShieldCheck, accent: 'text-emerald-600' },
      { label: 'Suspended', value: stats?.suspendedBusinesses ?? 0, icon: PauseCircle, accent: 'text-amber-600' },
      { label: 'Users', value: stats?.totalUsers ?? 0, icon: Users, accent: 'text-blue-600' },
      { label: 'Pipeline Value', value: formatMoney(stats?.pipelineValue), icon: DollarSign, accent: 'text-indigo-600' },
      { label: 'Recorded Revenue', value: formatMoney(stats?.totalRevenue), icon: DollarSign, accent: 'text-emerald-700' },
    ],
    [stats]
  );

  return (
    <div className="min-h-screen bg-[#F6F7FA] text-slate-900">
      {/* Header */}
      <header className="sticky top-0 z-30 bg-white/90 backdrop-blur border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-slate-900 text-white flex items-center justify-center">
              <Building2 className="w-5 h-5" />
            </div>
            <div>
              <div className="text-sm font-black tracking-tight">Nexus Platform</div>
              <div className="text-[10px] font-semibold uppercase tracking-widest text-slate-500">
                Tenant Control Plane
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => loadAll(true)}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Refresh</span>
            </button>
            <button
              onClick={() => logout()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Sign out</span>
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        {error && (
          <div className="mb-6 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
            <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* Stats */}
        <section className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
          {totals.map((item) => (
            <StatCard key={item.label} {...item} />
          ))}
        </section>

        {/* Toolbar */}
        <section className="mt-8 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-extrabold tracking-tight">Workspaces</h1>
            <p className="text-xs text-slate-500 mt-1">
              Provision organizations, adjust plans and modules, and suspend a tenant without
              touching the database.
            </p>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                value={searchInput}
                onChange={(event) => setSearchInput(event.target.value)}
                placeholder="Search workspaces..."
                className="w-full sm:w-64 pl-9 pr-3 py-2 rounded-xl border border-slate-200 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-slate-900/10"
              />
            </div>
            <select
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value)}
              className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-slate-900/10"
            >
              <option value="">All statuses</option>
              {STATUSES.map((status) => (
                <option key={status} value={status}>
                  {status}
                </option>
              ))}
            </select>
            <button
              onClick={() => setCreateOpen(true)}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700"
            >
              <Plus className="w-4 h-4" />
              New workspace
            </button>
          </div>
        </section>

        {/* Tenant table */}
        <section className="mt-4 bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-[10px] uppercase tracking-widest text-slate-500 bg-slate-50 border-b border-slate-200">
                  <th className="px-4 py-3 font-bold">Workspace</th>
                  <th className="px-4 py-3 font-bold">Owner</th>
                  <th className="px-4 py-3 font-bold">Plan</th>
                  <th className="px-4 py-3 font-bold">Status</th>
                  <th className="px-4 py-3 font-bold">Data</th>
                  <th className="px-4 py-3 font-bold">Created</th>
                  <th className="px-4 py-3 font-bold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading &&
                  Array.from({ length: 4 }).map((_, index) => (
                    <tr key={index}>
                      <td colSpan={7} className="px-4 py-5">
                        <div className="h-4 w-full max-w-md animate-pulse rounded bg-slate-100" />
                      </td>
                    </tr>
                  ))}

                {!loading && businesses.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center text-slate-500">
                      No workspaces match this filter.
                    </td>
                  </tr>
                )}

                {!loading &&
                  businesses.map((business) => (
                    <tr key={business._id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3">
                        <div className="font-semibold text-slate-900">{business.name}</div>
                        <div className="text-[11px] text-slate-500">
                          {business.industry || 'General'}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="text-slate-800">{business.owner?.name || '—'}</div>
                        <div className="text-[11px] text-slate-500">
                          {business.owner?.email || '—'}
                        </div>
                      </td>
                      <td className="px-4 py-3 capitalize text-slate-700">{business.plan}</td>
                      <td className="px-4 py-3">
                        <StatusBadge status={business.status} />
                        {business.status === 'suspended' && business.suspensionReason && (
                          <div className="mt-1 text-[10px] text-amber-700 max-w-[160px] truncate">
                            {business.suspensionReason}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-[11px] text-slate-600">
                        <div>{business.counts?.users ?? 0} users</div>
                        <div>{business.counts?.customers ?? 0} contacts</div>
                        <div>{formatMoney(business.counts?.revenue)} revenue</div>
                      </td>
                      <td className="px-4 py-3 text-[11px] text-slate-600">
                        {formatDate(business.createdAt)}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            onClick={() => openEdit(business)}
                            className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-[11px] font-semibold text-slate-700 hover:bg-white"
                          >
                            Edit
                          </button>
                          {business.status === 'active' ? (
                            <button
                              onClick={() => handleSuspend(business)}
                              className="p-1.5 rounded-lg border border-amber-200 text-amber-700 hover:bg-amber-50"
                              title="Suspend workspace"
                            >
                              <PauseCircle className="w-4 h-4" />
                            </button>
                          ) : (
                            <button
                              onClick={() => handleActivate(business)}
                              className="p-1.5 rounded-lg border border-emerald-200 text-emerald-700 hover:bg-emerald-50"
                              title="Activate workspace"
                            >
                              <PlayCircle className="w-4 h-4" />
                            </button>
                          )}
                          <button
                            onClick={() => {
                              setDeleting(business);
                              setDeleteConfirm('');
                            }}
                            className="p-1.5 rounded-lg border border-rose-200 text-rose-700 hover:bg-rose-50"
                            title="Delete workspace"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>

          {/* Pagination */}
          <div className="flex items-center justify-between px-4 py-3 border-t border-slate-200 bg-slate-50/60 text-xs text-slate-600">
            <span>
              {pagination.total} workspace{pagination.total === 1 ? '' : 's'}
            </span>
            <div className="flex items-center gap-2">
              <button
                onClick={() => setPage((value) => Math.max(1, value - 1))}
                disabled={page <= 1}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white disabled:opacity-40"
              >
                Previous
              </button>
              <span className="font-semibold">
                {pagination.page || page} / {Math.max(1, pagination.totalPages || 1)}
              </span>
              <button
                onClick={() => setPage((value) => value + 1)}
                disabled={page >= (pagination.totalPages || 1)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white disabled:opacity-40"
              >
                Next
              </button>
            </div>
          </div>
        </section>
      </main>

      {/* Create workspace drawer */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/40 p-4 sm:p-8">
          <form
            onSubmit={handleCreate}
            className="w-full max-w-2xl rounded-2xl bg-white shadow-2xl border border-slate-200"
          >
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <div>
                <h2 className="text-base font-extrabold">Provision a workspace</h2>
                <p className="text-[11px] text-slate-500">
                  Creates the organization and its first administrator account.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="p-1.5 rounded-lg hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-6 py-5 grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className="block">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
                  Company name
                </span>
                <input
                  required
                  value={createForm.companyName}
                  onChange={(event) =>
                    setCreateForm({ ...createForm, companyName: event.target.value })
                  }
                  className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                />
              </label>

              <label className="block">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
                  Industry
                </span>
                <input
                  value={createForm.industry}
                  onChange={(event) =>
                    setCreateForm({ ...createForm, industry: event.target.value })
                  }
                  placeholder="Software"
                  className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                />
              </label>

              <label className="block">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
                  Plan
                </span>
                <select
                  value={createForm.plan}
                  onChange={(event) => setCreateForm({ ...createForm, plan: event.target.value })}
                  className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-200 text-sm capitalize"
                >
                  {PLANS.map((plan) => (
                    <option key={plan} value={plan}>
                      {plan}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
                  Currency
                </span>
                <input
                  value={createForm.currency}
                  onChange={(event) =>
                    setCreateForm({ ...createForm, currency: event.target.value })
                  }
                  className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-200 text-sm uppercase"
                />
              </label>

              <label className="block sm:col-span-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
                  Administrator name
                </span>
                <input
                  value={createForm.adminName}
                  onChange={(event) =>
                    setCreateForm({ ...createForm, adminName: event.target.value })
                  }
                  className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-200 text-sm"
                />
              </label>

              <label className="block">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
                  Administrator email
                </span>
                <input
                  required
                  type="email"
                  value={createForm.adminEmail}
                  onChange={(event) =>
                    setCreateForm({ ...createForm, adminEmail: event.target.value })
                  }
                  className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-200 text-sm"
                />
              </label>

              <label className="block">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
                  Temporary password
                </span>
                <input
                  required
                  type="text"
                  minLength={8}
                  value={createForm.adminPassword}
                  onChange={(event) =>
                    setCreateForm({ ...createForm, adminPassword: event.target.value })
                  }
                  className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-200 text-sm"
                />
              </label>

              <div className="sm:col-span-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
                  Enabled modules
                </span>
                <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  {moduleOptions.map((module) => (
                    <label
                      key={module.id}
                      className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-700"
                    >
                      <input
                        type="checkbox"
                        checked={createForm.enabledModules.includes(module.id)}
                        onChange={() => toggleModule(module.id)}
                      />
                      <span>{module.label}</span>
                    </label>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 px-6 py-4 border-t border-slate-200 bg-slate-50/60">
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="px-4 py-2 rounded-xl border border-slate-200 bg-white text-sm font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={creating}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700 disabled:opacity-50"
              >
                {creating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
                Create workspace
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Edit workspace drawer */}
      {editing && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/40 p-4 sm:p-8">
          <form
            onSubmit={handleSaveEdit}
            className="w-full max-w-xl rounded-2xl bg-white shadow-2xl border border-slate-200"
          >
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <div>
                <h2 className="text-base font-extrabold">Edit {editing.name}</h2>
                <p className="text-[11px] text-slate-500">
                  Changes apply to every member immediately.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="p-1.5 rounded-lg hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-6 py-5 grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className="block">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
                  Name
                </span>
                <input
                  value={editForm.name}
                  onChange={(event) => setEditForm({ ...editForm, name: event.target.value })}
                  className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-200 text-sm"
                />
              </label>
              <label className="block">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
                  Industry
                </span>
                <input
                  value={editForm.industry}
                  onChange={(event) =>
                    setEditForm({ ...editForm, industry: event.target.value })
                  }
                  className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-200 text-sm"
                />
              </label>
              <label className="block">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
                  Plan
                </span>
                <select
                  value={editForm.plan}
                  onChange={(event) => setEditForm({ ...editForm, plan: event.target.value })}
                  className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-200 text-sm capitalize"
                >
                  {PLANS.map((plan) => (
                    <option key={plan} value={plan}>
                      {plan}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
                  Status
                </span>
                <select
                  value={editForm.status}
                  onChange={(event) => setEditForm({ ...editForm, status: event.target.value })}
                  className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-200 text-sm capitalize"
                >
                  {STATUSES.map((status) => (
                    <option key={status} value={status}>
                      {status}
                    </option>
                  ))}
                </select>
              </label>

              {editForm.status === 'suspended' && (
                <label className="block sm:col-span-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
                    Suspension reason
                  </span>
                  <input
                    value={editForm.suspensionReason}
                    onChange={(event) =>
                      setEditForm({ ...editForm, suspensionReason: event.target.value })
                    }
                    className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-200 text-sm"
                  />
                </label>
              )}

              <div className="sm:col-span-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
                  Enabled modules
                </span>
                <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  {moduleOptions.map((module) => (
                    <label
                      key={module.id}
                      className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-700"
                    >
                      <input
                        type="checkbox"
                        checked={editForm.enabledModules.includes(module.id)}
                        onChange={() => toggleEditModule(module.id)}
                      />
                      <span>{module.label}</span>
                    </label>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 px-6 py-4 border-t border-slate-200 bg-slate-50/60">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 bg-white text-sm font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingEdit}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800 disabled:opacity-50"
              >
                {savingEdit ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                Save changes
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete confirmation */}
      {deleting && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white shadow-2xl border border-slate-200 p-6">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-full bg-rose-50 text-rose-700 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-base font-extrabold">Delete “{deleting.name}”?</h2>
                <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                  This permanently removes the workspace, its users and every contact, deal,
                  order, campaign and log that belongs to it. This cannot be undone.
                </p>
              </div>
            </div>

            <label className="mt-5 block">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
                Type the workspace name to confirm
              </span>
              <input
                value={deleteConfirm}
                onChange={(event) => setDeleteConfirm(event.target.value)}
                placeholder={deleting.name}
                className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-200 text-sm"
              />
            </label>

            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                onClick={() => {
                  setDeleting(null);
                  setDeleteConfirm('');
                }}
                className="px-4 py-2 rounded-xl border border-slate-200 bg-white text-sm font-semibold"
              >
                Cancel
              </button>
              <button
                onClick={handleDelete}
                disabled={deleteConfirm !== deleting.name || deletingBusy}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 text-white text-sm font-semibold hover:bg-rose-700 disabled:opacity-40"
              >
                {deletingBusy ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Trash2 className="w-4 h-4" />
                )}
                Delete permanently
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default PlatformAdmin;
