import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
    CheckCircle,
    ChevronLeft,
    Clock,
    Download,
    Package,
    QrCode,
    RefreshCw,
    Search,
    Users,
    XCircle,
} from 'lucide-react';
import { api } from '../../api/client';
import { Pagination } from '../../components/ui/Pagination';
import { downloadBlob } from '../../lib/downloadBlob';
import { formatDateTime } from '../../lib/format';

function escapeCsvCell(value) {
    const str = value === null || value === undefined ? '' : String(value);
    const neutralized = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
    return `"${neutralized.replace(/"/g, '""')}"`;
}

const STATUS_TABS = [
    { key: '', label: 'All Eligible' },
    { key: 'PENDING', label: 'Pending' },
    { key: 'ISSUED', label: 'Issued' },
];

export default function AdminKitDistribution() {
    const [searchParams, setSearchParams] = useSearchParams();

    const [kitStatus, setKitStatus] = useState(
        () => (searchParams.get('kit') || '').toUpperCase()
    );
    const [regType, setRegType] = useState(() => (searchParams.get('type') || '').toUpperCase());
    const [searchInput, setSearchInput] = useState(() => searchParams.get('q') || '');
    const [appliedSearch, setAppliedSearch] = useState(() => searchParams.get('q') || '');
    const [sort, setSort] = useState(() => searchParams.get('sort') || 'date-desc');
    const [page, setPage] = useState(() => Math.max(1, Number(searchParams.get('page') || 1)));

    const [data, setData] = useState({ items: [], total: 0, page: 1, pages: 1 });
    const [stats, setStats] = useState({ eligible: 0, issued: 0, pending: 0 });
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);
    const [exporting, setExporting] = useState(false);
    const [issuingId, setIssuingId] = useState(null);
    const [notice, setNotice] = useState(null);

    const syncUrlParams = useCallback(
        ({ kit, type, q, sortVal, pageVal }) => {
            const params = new URLSearchParams();
            if (kit) params.set('kit', kit);
            if (type) params.set('type', type);
            if (q) params.set('q', q);
            if (sortVal && sortVal !== 'date-desc') params.set('sort', sortVal);
            if (pageVal > 1) params.set('page', String(pageVal));
            setSearchParams(params, { replace: true });
        },
        [setSearchParams]
    );

    const loadStats = useCallback(async () => {
        const [eligibleRes, issuedRes, pendingRes] = await Promise.all([
            api.listAdminUsers({ payment_status: 'VERIFIED', limit: 1 }),
            api.listAdminUsers({ payment_status: 'VERIFIED', kit_status: 'ISSUED', limit: 1 }),
            api.listAdminUsers({ payment_status: 'VERIFIED', kit_status: 'PENDING', limit: 1 }),
        ]);
        setStats({
            eligible: eligibleRes?.total ?? 0,
            issued: issuedRes?.total ?? 0,
            pending: pendingRes?.total ?? 0,
        });
    }, []);

    const loadList = useCallback(async () => {
        const res = await api.listAdminUsers({
            payment_status: 'VERIFIED',
            kit_status: kitStatus || undefined,
            registration_type: regType || undefined,
            search: appliedSearch.trim() || undefined,
            sort,
            page,
            limit: 25,
        });
        setData({
            items: res?.items || [],
            total: res?.total ?? 0,
            page: res?.page ?? page,
            pages: res?.pages ?? 1,
        });
    }, [kitStatus, regType, appliedSearch, sort, page]);

    const loadAll = useCallback(
        async (showSpinner = true) => {
            if (showSpinner) setLoading(true);
            else setRefreshing(true);
            try {
                await Promise.all([loadStats(), loadList()]);
            } catch (err) {
                setNotice({
                    type: 'error',
                    text: err?.message || 'Failed to load kit distribution records.',
                });
            } finally {
                setLoading(false);
                setRefreshing(false);
            }
        },
        [loadStats, loadList]
    );

    useEffect(() => {
        loadAll(true);
    }, [loadAll]);

    const handleTabChange = (nextKit) => {
        setKitStatus(nextKit);
        setPage(1);
        syncUrlParams({
            kit: nextKit,
            type: regType,
            q: appliedSearch,
            sortVal: sort,
            pageVal: 1,
        });
    };

    const handleFilterSubmit = (e) => {
        e.preventDefault();
        const trimmed = searchInput.trim();
        setAppliedSearch(trimmed);
        setPage(1);
        syncUrlParams({
            kit: kitStatus,
            type: regType,
            q: trimmed,
            sortVal: sort,
            pageVal: 1,
        });
    };

    const handleTypeChange = (nextType) => {
        setRegType(nextType);
        setPage(1);
        syncUrlParams({
            kit: kitStatus,
            type: nextType,
            q: appliedSearch,
            sortVal: sort,
            pageVal: 1,
        });
    };

    const handleSortChange = (nextSort) => {
        setSort(nextSort);
        setPage(1);
        syncUrlParams({
            kit: kitStatus,
            type: regType,
            q: appliedSearch,
            sortVal: nextSort,
            pageVal: 1,
        });
    };

    const handlePageChange = (nextPage) => {
        setPage(nextPage);
        syncUrlParams({
            kit: kitStatus,
            type: regType,
            q: appliedSearch,
            sortVal: sort,
            pageVal: nextPage,
        });
    };

    const handleReset = () => {
        setKitStatus('');
        setRegType('');
        setSearchInput('');
        setAppliedSearch('');
        setSort('date-desc');
        setPage(1);
        setSearchParams({}, { replace: true });
    };

    const handleIssueKit = async (user) => {
        const fullName = `${user.first_name || ''} ${user.last_name || ''}`.trim() || user.email;
        const confirmed = window.confirm(
            `Issue symposium kit to ${fullName} (${user.shackles_id || 'No ID'})?\n\nThis action cannot be undone from the scanner terminal.`
        );
        if (!confirmed) return;

        setIssuingId(user.id);
        setNotice(null);
        try {
            const res = await api.issueKit({
                user_id: user.id,
                station_id: 'ADMIN_CONSOLE',
                operation_id: `kit-admin-${user.id}-${Date.now()}`,
            });
            if (res?.already_issued) {
                setNotice({ type: 'error', text: res.message || `Kit already issued to ${fullName}.` });
            } else {
                setNotice({ type: 'success', text: `Kit issued to ${fullName}.` });
            }
            await loadAll(false);
        } catch (err) {
            setNotice({ type: 'error', text: err?.message || 'Failed to issue kit.' });
        } finally {
            setIssuingId(null);
        }
    };

    const handleExportCsv = async () => {
        setExporting(true);
        setNotice(null);
        try {
            const allRows = [];
            let currentPage = 1;
            let totalPages = 1;

            do {
                const res = await api.listAdminUsers({
                    payment_status: 'VERIFIED',
                    kit_status: kitStatus || undefined,
                    registration_type: regType || undefined,
                    search: appliedSearch.trim() || undefined,
                    sort,
                    page: currentPage,
                    limit: 200,
                });
                allRows.push(...(res?.items || []));
                totalPages = res?.pages ?? 1;
                currentPage += 1;
            } while (currentPage <= totalPages);

            const headers = [
                'Shackles ID',
                'First Name',
                'Last Name',
                'Email',
                'Phone',
                'College',
                'Department',
                'Year',
                'Registration Type',
                'Kit Status',
                'Kit Issued At',
            ];
            const lines = [
                headers.map(escapeCsvCell).join(','),
                ...allRows.map((u) =>
                    [
                        u.shackles_id || '',
                        u.first_name || '',
                        u.last_name || '',
                        u.email || '',
                        u.phone || '',
                        u.college_name || '',
                        u.department || '',
                        u.year_of_study || '',
                        u.registration_type || '',
                        u.kit_status || '',
                        u.kit_issued_at || '',
                    ]
                        .map(escapeCsvCell)
                        .join(',')
                ),
            ];
            const blob = new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
            const suffix = kitStatus ? `-${kitStatus.toLowerCase()}` : '';
            downloadBlob(blob, `kit-distribution${suffix}.csv`);
        } catch (err) {
            setNotice({ type: 'error', text: err?.message || 'Failed to export CSV.' });
        } finally {
            setExporting(false);
        }
    };

    const progressPct =
        stats.eligible > 0 ? Math.min(100, Math.round((stats.issued / stats.eligible) * 100)) : 0;

    return (
        <div className="min-h-screen bg-gray-50 p-2 sm:p-4 md:p-6">
            <div className="max-w-7xl mx-auto space-y-6 sm:space-y-8">
                {/* Header */}
                <div className="flex flex-col gap-4">
                    <Link
                        to="/admin/adminDashboard"
                        className="inline-flex items-center gap-1.5 text-sm font-semibold text-gray-500 hover:text-gray-900 w-fit"
                    >
                        <ChevronLeft className="w-4 h-4" />
                        Back to Dashboard
                    </Link>

                    <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
                        <div>
                            <h1 className="text-2xl sm:text-3xl font-bold text-gray-900">
                                Kit Distribution
                            </h1>
                            <p className="text-gray-600 text-sm sm:text-base mt-1">
                                Track symposium kit collection for verified participants, issue kits
                                manually, or launch the QR scanner.
                            </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                            <button
                                type="button"
                                onClick={handleExportCsv}
                                disabled={exporting}
                                className="inline-flex items-center gap-2 px-4 py-2 bg-white border border-gray-300 text-gray-700 rounded-lg hover:bg-gray-50 disabled:opacity-50 transition text-sm font-medium cursor-pointer"
                            >
                                <Download className="w-4 h-4" />
                                {exporting ? 'Exporting...' : 'Export CSV'}
                            </button>
                            <button
                                type="button"
                                onClick={() => loadAll(false)}
                                disabled={refreshing || loading}
                                className="inline-flex items-center gap-2 px-4 py-2 bg-white border border-gray-300 text-gray-700 rounded-lg hover:bg-gray-50 disabled:opacity-50 transition text-sm font-medium cursor-pointer"
                            >
                                <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
                                Refresh
                            </button>
                            <Link
                                to="/admin/scanner/kit"
                                className="inline-flex items-center gap-2 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition text-sm font-semibold shadow-xs"
                            >
                                <QrCode className="w-4 h-4" />
                                Open Kit Scanner
                            </Link>
                        </div>
                    </div>
                </div>

                {/* Alert Banner */}
                {notice && (
                    <div
                        className={`p-4 rounded-xl border flex items-center justify-between gap-3 text-sm font-medium ${
                            notice.type === 'success'
                                ? 'bg-green-50 text-green-800 border-green-200'
                                : 'bg-red-50 text-red-800 border-red-200'
                        }`}
                    >
                        <div className="flex items-center gap-2.5">
                            {notice.type === 'success' ? (
                                <CheckCircle className="w-4 h-4 shrink-0" />
                            ) : (
                                <XCircle className="w-4 h-4 shrink-0" />
                            )}
                            <span>{notice.text}</span>
                        </div>
                        <button
                            type="button"
                            onClick={() => setNotice(null)}
                            className="text-xs underline opacity-75 hover:opacity-100 cursor-pointer"
                        >
                            Dismiss
                        </button>
                    </div>
                )}

                {/* Summary Cards */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                    <div className="bg-white border border-gray-200 rounded-xl p-5 shadow-xs">
                        <div className="flex items-center justify-between">
                            <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">
                                Eligible Participants
                            </p>
                            <Users className="w-5 h-5 text-blue-600" />
                        </div>
                        <p className="mt-2 text-3xl font-bold text-gray-900">{stats.eligible}</p>
                        <p className="mt-1 text-xs text-gray-500">Payment verified</p>
                    </div>

                    <div className="bg-white border border-gray-200 rounded-xl p-5 shadow-xs">
                        <div className="flex items-center justify-between">
                            <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">
                                Kits Issued
                            </p>
                            <Package className="w-5 h-5 text-teal-600" />
                        </div>
                        <p className="mt-2 text-3xl font-bold text-teal-700">{stats.issued}</p>
                        <p className="mt-1 text-xs text-gray-500">Collected at desk</p>
                    </div>

                    <div className="bg-white border border-gray-200 rounded-xl p-5 shadow-xs">
                        <div className="flex items-center justify-between">
                            <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">
                                Pending Collection
                            </p>
                            <Clock className="w-5 h-5 text-amber-600" />
                        </div>
                        <p className="mt-2 text-3xl font-bold text-amber-600">{stats.pending}</p>
                        <p className="mt-1 text-xs text-gray-500">Yet to collect</p>
                    </div>

                    <div className="bg-white border border-gray-200 rounded-xl p-5 shadow-xs">
                        <div className="flex items-center justify-between">
                            <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">
                                Distribution Progress
                            </p>
                            <span className="text-sm font-bold text-gray-900">{progressPct}%</span>
                        </div>
                        <div className="mt-4 w-full h-3 bg-gray-100 rounded-full overflow-hidden">
                            <div
                                className="h-full bg-teal-600 rounded-full transition-all duration-300"
                                style={{ width: `${progressPct}%` }}
                            />
                        </div>
                        <p className="mt-2 text-xs text-gray-500">
                            {stats.issued} of {stats.eligible} kits handed over
                        </p>
                    </div>
                </div>

                {/* Tabs & Filters */}
                <div className="bg-white border border-gray-200 rounded-xl p-4 shadow-xs space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 pb-3">
                        <div className="flex flex-wrap gap-2">
                            {STATUS_TABS.map((tab) => {
                                const active = kitStatus === tab.key;
                                const count =
                                    tab.key === ''
                                        ? stats.eligible
                                        : tab.key === 'ISSUED'
                                          ? stats.issued
                                          : stats.pending;
                                return (
                                    <button
                                        key={tab.key || 'all'}
                                        type="button"
                                        onClick={() => handleTabChange(tab.key)}
                                        className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-sm font-semibold transition cursor-pointer ${
                                            active
                                                ? 'bg-gray-900 text-white'
                                                : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                                        }`}
                                    >
                                        <span>{tab.label}</span>
                                        <span
                                            className={`px-1.5 py-0.5 rounded-md text-xs ${
                                                active
                                                    ? 'bg-white/20 text-white'
                                                    : 'bg-white text-gray-600'
                                            }`}
                                        >
                                            {count}
                                        </span>
                                    </button>
                                );
                            })}
                        </div>
                        <p className="text-xs text-gray-500 font-medium">
                            Showing {data.items.length} of {data.total} matching
                        </p>
                    </div>

                    <form
                        onSubmit={handleFilterSubmit}
                        className="flex flex-col lg:flex-row gap-3 lg:items-center"
                    >
                        <div className="relative flex-1">
                            <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                            <input
                                type="text"
                                value={searchInput}
                                onChange={(e) => setSearchInput(e.target.value)}
                                placeholder="Search by name, Shackles ID, email, phone, or college..."
                                className="w-full pl-9 pr-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                            />
                        </div>

                        <div className="flex flex-wrap gap-2">
                            <select
                                value={regType}
                                onChange={(e) => handleTypeChange(e.target.value)}
                                className="px-3 py-2 border border-gray-300 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                            >
                                <option value="">All types</option>
                                <option value="GENERAL">General</option>
                                <option value="WORKSHOP">Workshop</option>
                                <option value="COMBO">Combo</option>
                            </select>

                            <select
                                value={sort}
                                onChange={(e) => handleSortChange(e.target.value)}
                                className="px-3 py-2 border border-gray-300 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                            >
                                <option value="date-desc">Newest registered</option>
                                <option value="name-asc">Name A–Z</option>
                                <option value="name-desc">Name Z–A</option>
                                <option value="type">Registration type</option>
                            </select>

                            <button
                                type="submit"
                                className="px-4 py-2 bg-gray-900 text-white rounded-lg text-sm font-semibold hover:bg-gray-800 transition cursor-pointer"
                            >
                                Search
                            </button>

                            <button
                                type="button"
                                onClick={handleReset}
                                className="px-4 py-2 border border-gray-300 text-gray-700 rounded-lg text-sm font-medium hover:bg-gray-50 transition cursor-pointer"
                            >
                                Reset
                            </button>
                        </div>
                    </form>
                </div>

                {/* Table */}
                <div className="bg-white border border-gray-200 rounded-xl shadow-xs overflow-hidden">
                    <div className="overflow-x-auto">
                        <table className="w-full text-left text-sm">
                            <thead className="bg-gray-100 text-gray-600 uppercase text-xs">
                                <tr>
                                    <th className="px-4 py-3">Shackles ID</th>
                                    <th className="px-4 py-3">Participant</th>
                                    <th className="px-4 py-3">College</th>
                                    <th className="px-4 py-3">Contact</th>
                                    <th className="px-4 py-3">Type</th>
                                    <th className="px-4 py-3">Kit Status</th>
                                    <th className="px-4 py-3">Issued At</th>
                                    <th className="px-4 py-3 text-right">Action</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-100">
                                {loading ? (
                                    <tr>
                                        <td
                                            colSpan={8}
                                            className="px-6 py-12 text-center text-gray-500 text-sm"
                                        >
                                            Loading kit distribution records...
                                        </td>
                                    </tr>
                                ) : data.items.length === 0 ? (
                                    <tr>
                                        <td
                                            colSpan={8}
                                            className="px-6 py-12 text-center text-gray-500 text-sm"
                                        >
                                            No verified participants match the current filters.
                                        </td>
                                    </tr>
                                ) : (
                                    data.items.map((user) => {
                                        const isIssued = user.kit_status === 'ISSUED';
                                        const isIssuing = issuingId === user.id;
                                        return (
                                            <tr key={user.id} className="hover:bg-gray-50">
                                                <td className="px-4 py-3 align-top text-xs font-mono font-semibold text-gray-800 whitespace-nowrap">
                                                    {user.shackles_id || '--'}
                                                </td>
                                                <td className="px-4 py-3 align-top">
                                                    <div className="font-semibold text-gray-900">
                                                        {user.first_name} {user.last_name}
                                                    </div>
                                                    <div className="text-xs text-gray-500">
                                                        {[
                                                            user.department,
                                                            user.year_of_study
                                                                ? `Year ${user.year_of_study}`
                                                                : null,
                                                        ]
                                                            .filter(Boolean)
                                                            .join(' • ') || '--'}
                                                    </div>
                                                </td>
                                                <td className="px-4 py-3 align-top text-gray-700">
                                                    {user.college_name || '--'}
                                                </td>
                                                <td className="px-4 py-3 align-top text-xs">
                                                    <div className="text-gray-800">
                                                        {user.phone || '--'}
                                                    </div>
                                                    <div className="text-gray-500">
                                                        {user.email || '--'}
                                                    </div>
                                                </td>
                                                <td className="px-4 py-3 align-top">
                                                    <span
                                                        className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold border ${
                                                            user.registration_type === 'GENERAL'
                                                                ? 'bg-blue-50 text-blue-700 border-blue-200'
                                                                : user.registration_type ===
                                                                    'WORKSHOP'
                                                                  ? 'bg-purple-50 text-purple-700 border-purple-200'
                                                                  : 'bg-orange-50 text-orange-700 border-orange-200'
                                                        }`}
                                                    >
                                                        {user.registration_type}
                                                    </span>
                                                </td>
                                                <td className="px-4 py-3 align-top">
                                                    <span
                                                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold ${
                                                            isIssued
                                                                ? 'bg-green-100 text-green-700'
                                                                : 'bg-amber-100 text-amber-700'
                                                        }`}
                                                    >
                                                        <span
                                                            className={`w-1.5 h-1.5 rounded-full ${
                                                                isIssued
                                                                    ? 'bg-green-500'
                                                                    : 'bg-amber-500'
                                                            }`}
                                                        />
                                                        {isIssued ? 'ISSUED' : 'PENDING'}
                                                    </span>
                                                </td>
                                                <td className="px-4 py-3 align-top text-xs text-gray-600 whitespace-nowrap">
                                                    {isIssued
                                                        ? formatDateTime(user.kit_issued_at)
                                                        : '--'}
                                                </td>
                                                <td className="px-4 py-3 align-top text-right whitespace-nowrap">
                                                    {isIssued ? (
                                                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-green-700">
                                                            <CheckCircle className="w-3.5 h-3.5" />
                                                            Done
                                                        </span>
                                                    ) : (
                                                        <button
                                                            type="button"
                                                            onClick={() => handleIssueKit(user)}
                                                            disabled={isIssuing}
                                                            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-blue-600 hover:bg-blue-700 disabled:bg-gray-400 text-white rounded-lg text-xs font-semibold transition cursor-pointer"
                                                        >
                                                            <Package className="w-3.5 h-3.5" />
                                                            {isIssuing ? 'Issuing...' : 'Issue Kit'}
                                                        </button>
                                                    )}
                                                </td>
                                            </tr>
                                        );
                                    })
                                )}
                            </tbody>
                        </table>
                    </div>
                    <div className="px-4 pb-4">
                        <Pagination
                            page={data.page}
                            pages={data.pages}
                            onPageChange={handlePageChange}
                        />
                    </div>
                </div>
            </div>
        </div>
    );
}
