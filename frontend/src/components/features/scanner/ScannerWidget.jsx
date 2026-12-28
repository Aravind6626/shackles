import { useEffect, useRef, useState, useCallback } from 'react';
import { Scanner } from '@yudiel/react-qr-scanner';
import {
    CheckCircle2,
    UserPlus,
    X,
    Users,
    Keyboard,
    Package,
    ClipboardCheck,
    Search,
    Lock,
    Plus,
    RefreshCw,
} from 'lucide-react';
import { api } from '../../../api/client';

const SCAN_MODES = [
    {
        id: 'KIT',
        label: 'Kit Distribution',
        shortDesc: 'Scan & issue kit',
        icon: Package,
        activeClass: 'bg-teal-600/20 text-teal-300 border-teal-500/60 shadow-teal-950/50',
        badgeClass: 'text-teal-400',
    },
    {
        id: 'ATTENDANCE',
        label: 'Attendance Marking',
        shortDesc: 'Mark event check-in',
        icon: ClipboardCheck,
        activeClass: 'bg-emerald-600/20 text-emerald-300 border-emerald-500/60 shadow-emerald-950/50',
        badgeClass: 'text-emerald-400',
    },
    {
        id: 'REGISTER',
        label: 'Register Event',
        shortDesc: 'On-spot event signup',
        icon: UserPlus,
        activeClass: 'bg-blue-600/20 text-blue-300 border-blue-500/60 shadow-blue-950/50',
        badgeClass: 'text-blue-400',
    },
    {
        id: 'TEAM_ADD',
        label: 'Add to Team',
        shortDesc: 'Join existing team',
        icon: Users,
        activeClass: 'bg-indigo-600/20 text-indigo-300 border-indigo-500/60 shadow-indigo-950/50',
        badgeClass: 'text-indigo-400',
    },
];

export default function ScannerWidget({
    eventId,
    stationId = 'WEB_SCANNER',
    initialMode = 'ATTENDANCE',
}) {
    const [operationType, setOperationType] = useState(initialMode);
    const operationTypeRef = useRef(initialMode);
    const [feedback, setFeedback] = useState({ type: 'idle', message: 'AWAITING INPUT...' });
    const [isPaused, setIsPaused] = useState(false);

    // Scanned participant state
    const [participantDetails, setParticipantDetails] = useState(null);
    const [selectedAttendanceEvent, setSelectedAttendanceEvent] = useState('');
    const [selectedRegisterEvent, setSelectedRegisterEvent] = useState('');

    // Add-to-team state
    const [selectedTeamEventId, setSelectedTeamEventId] = useState('');
    const [eventTeams, setEventTeams] = useState([]);
    const [teamSearch, setTeamSearch] = useState('');
    const [teamsLoading, setTeamsLoading] = useState(false);
    const [teamsError, setTeamsError] = useState('');
    const [addingTeamId, setAddingTeamId] = useState(null);

    // Manual / USB scanner fallback
    const [showManual, setShowManual] = useState(false);
    const [manualInput, setManualInput] = useState('');

    // Team creation modal state
    const [showTeamModal, setShowTeamModal] = useState(false);
    const [teamName, setTeamName] = useState('');
    const [teamMembers, setTeamMembers] = useState([]);
    const [teamEventId, setTeamEventId] = useState('');
    const [teamLoading, setTeamLoading] = useState(false);

    const resetTimerRef = useRef(null);

    useEffect(() => {
        operationTypeRef.current = operationType;
    }, [operationType]);

    useEffect(() => {
        return () => {
            if (resetTimerRef.current) clearTimeout(resetTimerRef.current);
        };
    }, []);

    const clearResetTimer = useCallback(() => {
        if (resetTimerRef.current) {
            clearTimeout(resetTimerRef.current);
            resetTimerRef.current = null;
        }
    }, []);

    const resetAll = useCallback(() => {
        clearResetTimer();
        setParticipantDetails(null);
        setSelectedAttendanceEvent('');
        setSelectedRegisterEvent('');
        setSelectedTeamEventId('');
        setEventTeams([]);
        setTeamSearch('');
        setTeamsError('');
        setAddingTeamId(null);
        setShowTeamModal(false);
        setTeamName('');
        setTeamMembers([]);
        setTeamEventId('');
        setManualInput('');
        setFeedback({ type: 'idle', message: 'AWAITING INPUT...' });
        setIsPaused(false);
    }, [clearResetTimer]);

    const scheduleReset = useCallback(
        (ms = 2500) => {
            clearResetTimer();
            resetTimerRef.current = setTimeout(() => {
                setFeedback({ type: 'idle', message: 'AWAITING INPUT...' });
                setIsPaused(false);
            }, ms);
        },
        [clearResetTimer]
    );

    const handleModeChange = (nextMode) => {
        if (nextMode === operationType) return;
        setOperationType(nextMode);
        operationTypeRef.current = nextMode;
        resetAll();
    };

    const loadTeamsForEvent = useCallback(async (evId, query = '') => {
        if (!evId) {
            setEventTeams([]);
            setTeamsError('');
            return;
        }
        setTeamsLoading(true);
        setTeamsError('');
        try {
            const res = await api.listScannerTeams(evId, query);
            setEventTeams(res?.teams || []);
        } catch (err) {
            setEventTeams([]);
            setTeamsError(err?.message || 'Failed to load teams.');
        } finally {
            setTeamsLoading(false);
        }
    }, []);

    useEffect(() => {
        if (operationType === 'TEAM_ADD' && participantDetails && selectedTeamEventId) {
            loadTeamsForEvent(selectedTeamEventId, teamSearch);
        }
    }, [operationType, participantDetails, selectedTeamEventId, teamSearch, loadTeamsForEvent]);

    const handleScan = useCallback(
        async (decodedText) => {
            const raw = decodedText?.trim();
            if (!raw || isPaused) return;

            setIsPaused(true);
            setFeedback({ type: 'processing', message: 'DECRYPTING PAYLOAD...' });

            try {
                const decoded = await api.decodeQr(raw);
                const user = decoded?.user;
                if (!user?.id) {
                    setFeedback({ type: 'error', message: 'INVALID PARTICIPANT DATA' });
                    scheduleReset();
                    return;
                }

                const mode = operationTypeRef.current;

                // Direct KIT mode: issue immediately on scan
                if (mode === 'KIT') {
                    const kitRes = await api.issueKit({
                        user_id: user.id,
                        station_id: stationId || 'WEB_SCANNER',
                        operation_id: `kit-${user.id}-${Date.now()}`,
                    });
                    if (kitRes.already_issued || kitRes.already_processed) {
                        setFeedback({
                            type: 'warning',
                            message: (kitRes.message || 'KIT ALREADY ISSUED').toUpperCase(),
                        });
                    } else {
                        setFeedback({
                            type: 'success',
                            message: (kitRes.message || `KIT ISSUED TO ${user.first_name}`).toUpperCase(),
                        });
                    }
                    scheduleReset();
                    return;
                }

                // Direct event-scoped attendance mode
                if (mode === 'ATTENDANCE' && eventId) {
                    const attRes = await api.markAttendance({
                        user_id: user.id,
                        event_id: eventId,
                        station_id: stationId || 'WEB_SCANNER',
                        operation_id: `att-${user.id}-${eventId}-${Date.now()}`,
                    });
                    if (attRes.already_attended || attRes.already_processed) {
                        setFeedback({
                            type: 'warning',
                            message: (attRes.message || 'ALREADY MARKED PRESENT').toUpperCase(),
                        });
                    } else {
                        setFeedback({
                            type: 'success',
                            message: (attRes.message || 'ATTENDANCE MARKED').toUpperCase(),
                        });
                    }
                    scheduleReset();
                    return;
                }

                const registeredEvents = (decoded.registrations || []).map((r) => ({
                    id: r.event_id,
                    name: r.event_name,
                    type: r.event_type || 'OTHER',
                    attended: Boolean(r.attended),
                    teamName: r.team_name || null,
                    memberRole: r.member_role || null,
                }));
                const availableEvents = (decoded.available_events || []).map((ev) => ({
                    id: ev.id,
                    name: ev.name,
                    type: ev.type || 'OTHER',
                    participationMode: ev.participation_mode,
                    minTeamSize: ev.team_min_size,
                    maxTeamSize: ev.team_max_size,
                }));

                setFeedback({ type: 'success', message: 'PARTICIPANT FOUND' });
                setManualInput('');
                setParticipantDetails({
                    userId: user.id,
                    userName:
                        `${user.first_name || ''} ${user.last_name || ''}`.trim() || 'PARTICIPANT',
                    shacklesId: user.shackles_id || '',
                    kitStatus: decoded.kit_status || user.kit_status || 'PENDING',
                    registeredEvents,
                    availableEvents,
                });

                // Pre-select first matching option for faster desk operations
                if (mode === 'ATTENDANCE') {
                    const pendingEvent = registeredEvents.find((ev) => !ev.attended);
                    setSelectedAttendanceEvent(pendingEvent?.id || '');
                } else if (mode === 'TEAM_ADD') {
                    const teamEvents = availableEvents.filter(
                        (ev) => ev.participationMode === 'TEAM'
                    );
                    const defaultEv =
                        eventId && teamEvents.some((ev) => ev.id === eventId)
                            ? eventId
                            : teamEvents[0]?.id || '';
                    setSelectedTeamEventId(defaultEv);
                    setTeamSearch('');
                } else if (mode === 'REGISTER') {
                    setSelectedRegisterEvent(availableEvents[0]?.id || '');
                }
            } catch (err) {
                setFeedback({
                    type: 'error',
                    message: (err?.message || 'SCAN ERROR').toUpperCase(),
                });
                scheduleReset();
            }
        },
        [eventId, stationId, isPaused, scheduleReset]
    );

    const handleManualSubmit = (e) => {
        e.preventDefault();
        if (!manualInput.trim()) return;
        handleScan(manualInput.trim());
    };

    const handleMarkAttendance = async (targetEventId) => {
        const evId = targetEventId || selectedAttendanceEvent;
        if (!evId || !participantDetails?.userId) return;
        const userId = participantDetails.userId;
        setParticipantDetails(null);
        setFeedback({ type: 'processing', message: 'MARKING ATTENDANCE...' });
        try {
            const res = await api.markAttendance({
                user_id: userId,
                event_id: evId,
                station_id: stationId || 'WEB_SCANNER',
                operation_id: `att-${userId}-${evId}-${Date.now()}`,
            });
            if (res.already_attended || res.already_processed) {
                setFeedback({
                    type: 'warning',
                    message: (res.message || 'ALREADY ATTENDED').toUpperCase(),
                });
            } else {
                setFeedback({
                    type: 'success',
                    message: (res.message || 'ATTENDANCE MARKED').toUpperCase(),
                });
            }
        } catch (err) {
            setFeedback({
                type: 'error',
                message: (err?.message || 'FAILED TO MARK ATTENDANCE').toUpperCase(),
            });
        }
        resetTimerRef.current = setTimeout(resetAll, 2500);
    };

    const openCreateTeamModal = (evId) => {
        const selectedEvent = participantDetails?.availableEvents.find((ev) => ev.id === evId);
        if (!selectedEvent) return;
        setTeamEventId(evId);
        setTeamMembers(new Array(Math.max(1, (selectedEvent.maxTeamSize || 2) - 1)).fill(''));
        setShowTeamModal(true);
    };

    const handleRegister = async () => {
        if (!selectedRegisterEvent || !participantDetails?.shacklesId) return;
        const selectedEvent = participantDetails.availableEvents.find(
            (ev) => ev.id === selectedRegisterEvent
        );
        if (!selectedEvent) return;

        if (selectedEvent.participationMode === 'TEAM') {
            setOperationType('TEAM_ADD');
            operationTypeRef.current = 'TEAM_ADD';
            setSelectedTeamEventId(selectedRegisterEvent);
            setTeamSearch('');
            return;
        }

        setFeedback({ type: 'processing', message: 'REGISTERING...' });
        const shacklesId = participantDetails.shacklesId;
        setParticipantDetails(null);
        try {
            const res = await api.scannerRegisterEvent({
                shackles_id: shacklesId,
                event_id: selectedRegisterEvent,
                station_id: stationId || 'WEB_SCANNER',
            });
            setFeedback({
                type: 'success',
                message: (res.message || 'REGISTERED SUCCESSFULLY').toUpperCase(),
            });
        } catch (err) {
            setFeedback({
                type: 'error',
                message: (err?.message || 'REGISTRATION FAILED').toUpperCase(),
            });
        }
        resetTimerRef.current = setTimeout(resetAll, 2500);
    };

    const handleAddToTeam = async (team) => {
        if (!participantDetails?.userId || !team?.id) return;
        setAddingTeamId(team.id);
        setFeedback({ type: 'processing', message: `ADDING TO ${team.name.toUpperCase()}...` });
        try {
            const res = await api.scannerAddToTeam({
                team_id: team.id,
                user_id: participantDetails.userId,
                shackles_id: participantDetails.shacklesId || undefined,
                station_id: stationId || 'WEB_SCANNER',
                operation_id: `team-add-${team.id}-${participantDetails.userId}-${Date.now()}`,
                lock_if_full: true,
            });
            setFeedback({
                type: 'success',
                message: (
                    res?.message || `ADDED TO ${team.name}`
                ).toUpperCase(),
            });
            setParticipantDetails(null);
            setEventTeams([]);
            resetTimerRef.current = setTimeout(resetAll, 2800);
        } catch (err) {
            setFeedback({
                type: 'error',
                message: (err?.message || 'FAILED TO ADD TO TEAM').toUpperCase(),
            });
        } finally {
            setAddingTeamId(null);
        }
    };

    const handleCreateTeam = async (lockStatus) => {
        if (!participantDetails?.shacklesId || !teamEventId) return;
        if (!teamName.trim()) {
            setFeedback({ type: 'error', message: 'TEAM NAME REQUIRED' });
            return;
        }

        const memberIds = teamMembers.map((id) => id.trim()).filter(Boolean);
        if (lockStatus === 'LOCKED' && memberIds.length < teamMembers.length) {
            const confirmLock = window.confirm('LOCK TEAM WITH VACANCIES?');
            if (!confirmLock) return;
        }

        setTeamLoading(true);
        try {
            await api.scannerCreateTeam({
                scanned_shackles_id: participantDetails.shacklesId,
                member_shackles_ids: memberIds,
                event_id: teamEventId,
                team_name: teamName.trim(),
                lock_status: lockStatus,
                station_id: stationId || 'WEB_SCANNER',
            });
            setFeedback({
                type: 'success',
                message: `TEAM "${teamName.trim().toUpperCase()}" CREATED`,
            });
            setShowTeamModal(false);
            setParticipantDetails(null);
            resetTimerRef.current = setTimeout(resetAll, 2500);
        } catch (err) {
            setFeedback({
                type: 'error',
                message: (err?.message || 'TEAM CREATION FAILED').toUpperCase(),
            });
        } finally {
            setTeamLoading(false);
        }
    };

    const activeMode = SCAN_MODES.find((m) => m.id === operationType) || SCAN_MODES[1];
    const availableTeamEvents =
        participantDetails?.availableEvents.filter((ev) => ev.participationMode === 'TEAM') || [];
    const registeredTeamEvents =
        participantDetails?.registeredEvents.filter((ev) => Boolean(ev.teamName)) || [];

    const getFeedbackStyles = () => {
        switch (feedback.type) {
            case 'success':
                return 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20';
            case 'warning':
                return 'bg-amber-500/10 text-amber-400 border-amber-500/20';
            case 'error':
                return 'bg-rose-500/10 text-rose-400 border-rose-500/20';
            case 'processing':
                return 'bg-blue-500/10 text-blue-400 border-blue-500/20 animate-pulse';
            default:
                return 'bg-slate-500/5 text-slate-400 border-slate-500/10';
        }
    };

    return (
        <div className="flex flex-col w-full max-w-lg mx-auto bg-slate-900 shadow-2xl rounded-3xl overflow-hidden border border-slate-800">
            {/* Terminal Header */}
            <div className="flex items-center justify-between px-6 py-4 bg-slate-950 border-b border-slate-800">
                <div className="flex items-center gap-3">
                    <div className="flex gap-1.5">
                        <div className="w-2.5 h-2.5 rounded-full bg-rose-500/50" />
                        <div className="w-2.5 h-2.5 rounded-full bg-amber-500/50" />
                        <div className="w-2.5 h-2.5 rounded-full bg-emerald-500/50" />
                    </div>
                    <span className="text-[10px] font-black text-slate-500 uppercase tracking-[0.25em]">
                        SCAN TERMINAL
                    </span>
                </div>
                <div className="flex items-center gap-2">
                    <div className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                    <span
                        className={`text-[9px] font-black tracking-widest uppercase ${activeMode.badgeClass}`}
                    >
                        {activeMode.label}
                    </span>
                </div>
            </div>

            {/* Structured Mode Selector */}
            <div className="p-4 bg-slate-950/60 border-b border-slate-800">
                <p className="text-[9px] font-black text-slate-500 uppercase tracking-[0.25em] mb-2.5 px-1">
                    Select Scanner Mode
                </p>
                <div className="grid grid-cols-2 gap-2">
                    {SCAN_MODES.map((mode) => {
                        const Icon = mode.icon;
                        const active = operationType === mode.id;
                        return (
                            <button
                                key={mode.id}
                                type="button"
                                onClick={() => handleModeChange(mode.id)}
                                className={`flex items-center gap-2.5 p-3 rounded-2xl border text-left transition-all duration-200 cursor-pointer ${
                                    active
                                        ? `${mode.activeClass} shadow-lg`
                                        : 'bg-slate-900/70 text-slate-400 border-slate-800 hover:border-slate-700 hover:text-slate-200'
                                }`}
                            >
                                <div
                                    className={`p-2 rounded-xl shrink-0 ${
                                        active ? 'bg-white/10' : 'bg-slate-800/80'
                                    }`}
                                >
                                    <Icon size={16} />
                                </div>
                                <div className="min-w-0">
                                    <p className="text-[11px] font-black tracking-wide leading-tight truncate">
                                        {mode.label}
                                    </p>
                                    <p className="text-[10px] opacity-70 truncate">
                                        {mode.shortDesc}
                                    </p>
                                </div>
                            </button>
                        );
                    })}
                </div>
            </div>

            {/* Viewfinder OR Structured Action Panel */}
            {!participantDetails ? (
                <div className="relative aspect-square w-full bg-slate-950 flex items-center justify-center overflow-hidden">
                    <div
                        className="absolute inset-0 z-0 opacity-10 pointer-events-none"
                        style={{
                            backgroundImage: 'radial-gradient(#475569 1px, transparent 1px)',
                            backgroundSize: '20px 20px',
                        }}
                    />

                    <div className="w-full h-full relative z-10">
                        <Scanner
                            paused={isPaused}
                            onScan={(result) => {
                                const rawValue = result?.[0]?.rawValue?.trim();
                                if (rawValue) handleScan(rawValue);
                            }}
                            onError={(error) => {
                                const msg =
                                    error instanceof Error ? error.message : 'CAMERA UNAVAILABLE';
                                setFeedback({ type: 'error', message: msg.toUpperCase() });
                            }}
                            formats={['qr_code']}
                            allowMultiple={false}
                            scanDelay={300}
                            sound={false}
                            constraints={{ facingMode: 'environment' }}
                            components={{ zoom: true, finder: true }}
                            styles={{
                                container: { width: '100%', height: '100%' },
                                video: { width: '100%', height: '100%', objectFit: 'cover' },
                            }}
                        />

                        {/* Scanning Animation */}
                        {!isPaused && (
                            <div className="absolute inset-0 pointer-events-none overflow-hidden z-20">
                                <div className="w-full h-[2px] bg-blue-500/70 shadow-[0_0_15px_#3b82f6] animate-scan-line" />
                            </div>
                        )}

                        {/* Processing overlay */}
                        {isPaused && (
                            <div className="absolute inset-0 bg-slate-950/80 flex flex-col items-center justify-center z-30 backdrop-blur-md">
                                <div className="relative">
                                    <div className="w-12 h-12 border-2 border-blue-500/20 rounded-full animate-ping absolute inset-0" />
                                    <div className="w-12 h-12 border-2 border-blue-500 border-t-transparent rounded-full animate-spin relative" />
                                </div>
                                <p className="mt-6 text-blue-400 text-[10px] font-black tracking-[0.4em] uppercase">
                                    {feedback.type === 'processing' ? 'Processing' : 'Standby'}
                                </p>
                            </div>
                        )}
                    </div>
                </div>
            ) : (
                <div className="p-5 bg-slate-900 space-y-5 max-h-[520px] overflow-y-auto">
                    {/* Scanned Participant Header */}
                    <div className="flex items-start justify-between gap-3 bg-slate-950 border border-slate-800 rounded-2xl p-4">
                        <div className="min-w-0">
                            <p className="text-[10px] font-black text-slate-500 uppercase tracking-widest mb-1">
                                Scanned Participant
                            </p>
                            <h3 className="text-base font-bold text-white truncate">
                                {participantDetails.userName}
                            </h3>
                            <div className="flex flex-wrap items-center gap-2 mt-1">
                                <span className="text-xs text-blue-400 font-mono">
                                    {participantDetails.shacklesId || 'NO SHACKLES ID'}
                                </span>
                                <span
                                    className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                                        participantDetails.kitStatus === 'ISSUED'
                                            ? 'bg-teal-500/20 text-teal-300'
                                            : 'bg-amber-500/20 text-amber-300'
                                    }`}
                                >
                                    KIT: {participantDetails.kitStatus}
                                </span>
                            </div>
                        </div>
                        <button
                            type="button"
                            onClick={resetAll}
                            className="p-2 rounded-xl bg-slate-800 text-slate-400 hover:text-white transition-colors cursor-pointer shrink-0"
                            aria-label="Cancel and scan next"
                        >
                            <X size={18} />
                        </button>
                    </div>

                    {/* ATTENDANCE MODE PANEL */}
                    {operationType === 'ATTENDANCE' && (
                        <div className="space-y-3">
                            <label className="text-[10px] font-black text-emerald-400 uppercase tracking-widest block">
                                Registered Events — Mark Attendance
                            </label>
                            {participantDetails.registeredEvents.length === 0 ? (
                                <div className="bg-slate-950 border border-slate-800 rounded-2xl p-5 text-center space-y-2">
                                    <p className="text-sm text-slate-400">
                                        Not registered for any events yet.
                                    </p>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setOperationType('REGISTER');
                                            operationTypeRef.current = 'REGISTER';
                                            setSelectedRegisterEvent(
                                                participantDetails.availableEvents[0]?.id || ''
                                            );
                                        }}
                                        className="text-xs font-bold text-blue-400 hover:underline cursor-pointer"
                                    >
                                        Switch to Register Event →
                                    </button>
                                </div>
                            ) : (
                                <div className="space-y-2">
                                    {participantDetails.registeredEvents.map((ev) => (
                                        <div
                                            key={ev.id}
                                            className="flex items-center justify-between gap-3 bg-slate-950 border border-slate-800 rounded-2xl p-3.5"
                                        >
                                            <div className="min-w-0">
                                                <p className="text-sm font-semibold text-white truncate">
                                                    {ev.name}
                                                </p>
                                                <p className="text-[11px] text-slate-400 truncate">
                                                    {ev.type}
                                                    {ev.teamName ? ` • Team: ${ev.teamName}` : ''}
                                                </p>
                                            </div>
                                            {ev.attended ? (
                                                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-3 py-1.5 rounded-xl shrink-0">
                                                    <CheckCircle2 size={14} />
                                                    Present
                                                </span>
                                            ) : (
                                                <button
                                                    type="button"
                                                    onClick={() => handleMarkAttendance(ev.id)}
                                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold rounded-xl transition cursor-pointer shrink-0"
                                                >
                                                    <CheckCircle2 size={14} />
                                                    Mark
                                                </button>
                                            )}
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>
                    )}

                    {/* REGISTER EVENT MODE PANEL */}
                    {operationType === 'REGISTER' && (
                        <div className="space-y-3">
                            <label className="text-[10px] font-black text-blue-400 uppercase tracking-widest block">
                                Register For Available Event
                            </label>
                            {!participantDetails.shacklesId ? (
                                <p className="text-sm text-amber-400 bg-amber-500/10 border border-amber-500/20 rounded-2xl p-4">
                                    Participant does not have a Shackles ID yet.
                                </p>
                            ) : participantDetails.availableEvents.length === 0 ? (
                                <p className="text-sm text-slate-400 text-center bg-slate-950 border border-slate-800 rounded-2xl p-5">
                                    Already registered for all active events.
                                </p>
                            ) : (
                                <div className="space-y-3">
                                    <select
                                        className="w-full bg-slate-950 border border-slate-700 rounded-xl text-sm text-white p-3 outline-none focus:border-blue-500 transition-colors"
                                        value={selectedRegisterEvent}
                                        onChange={(e) => setSelectedRegisterEvent(e.target.value)}
                                    >
                                        <option value="">-- Select Event --</option>
                                        {participantDetails.availableEvents.map((ev) => (
                                            <option key={ev.id} value={ev.id}>
                                                {ev.name} ({ev.participationMode})
                                            </option>
                                        ))}
                                    </select>
                                    {(() => {
                                        const ev = participantDetails.availableEvents.find(
                                            (x) => x.id === selectedRegisterEvent
                                        );
                                        if (!ev) return null;
                                        return ev.participationMode === 'TEAM' ? (
                                            <div className="grid grid-cols-2 gap-2">
                                                <button
                                                    type="button"
                                                    onClick={handleRegister}
                                                    className="flex items-center justify-center gap-1.5 bg-indigo-600 hover:bg-indigo-500 text-white py-3 px-3 rounded-xl text-xs font-black uppercase tracking-wider cursor-pointer"
                                                >
                                                    <Users size={15} />
                                                    Add to Existing
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => openCreateTeamModal(ev.id)}
                                                    className="flex items-center justify-center gap-1.5 bg-blue-600 hover:bg-blue-500 text-white py-3 px-3 rounded-xl text-xs font-black uppercase tracking-wider cursor-pointer"
                                                >
                                                    <Plus size={15} />
                                                    Create New Team
                                                </button>
                                            </div>
                                        ) : (
                                            <button
                                                type="button"
                                                onClick={handleRegister}
                                                className="w-full flex items-center justify-center gap-2 bg-blue-600 hover:bg-blue-500 text-white py-3 rounded-xl text-xs font-black uppercase tracking-wider cursor-pointer"
                                            >
                                                <UserPlus size={16} />
                                                Register Individual
                                            </button>
                                        );
                                    })()}
                                </div>
                            )}
                        </div>
                    )}

                    {/* ADD TO TEAM MODE PANEL */}
                    {operationType === 'TEAM_ADD' && (
                        <div className="space-y-4">
                            {availableTeamEvents.length === 0 ? (
                                <div className="bg-slate-950 border border-slate-800 rounded-2xl p-4 text-center space-y-2">
                                    <p className="text-sm text-slate-400">
                                        No open team events available for this participant.
                                    </p>
                                    {registeredTeamEvents.length > 0 && (
                                        <div className="text-xs text-slate-500 space-y-1 pt-2 border-t border-slate-800">
                                            <p className="font-bold uppercase tracking-wider text-slate-400">
                                                Already in teams:
                                            </p>
                                            {registeredTeamEvents.map((ev) => (
                                                <p key={ev.id}>
                                                    {ev.name} —{' '}
                                                    <span className="text-indigo-400 font-semibold">
                                                        {ev.teamName}
                                                    </span>
                                                </p>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            ) : (
                                <>
                                    <div className="space-y-2">
                                        <div className="flex items-center justify-between gap-2">
                                            <label className="text-[10px] font-black text-indigo-400 uppercase tracking-widest">
                                                1. Select Team Event
                                            </label>
                                            {selectedTeamEventId && participantDetails.shacklesId && (
                                                <button
                                                    type="button"
                                                    onClick={() =>
                                                        openCreateTeamModal(selectedTeamEventId)
                                                    }
                                                    className="inline-flex items-center gap-1 text-[10px] font-black text-blue-400 hover:text-blue-300 uppercase tracking-wider cursor-pointer"
                                                >
                                                    <Plus size={12} />
                                                    New Team
                                                </button>
                                            )}
                                        </div>
                                        <select
                                            className="w-full bg-slate-950 border border-slate-700 rounded-xl text-sm text-white p-3 outline-none focus:border-indigo-500 transition-colors"
                                            value={selectedTeamEventId}
                                            onChange={(e) => {
                                                setSelectedTeamEventId(e.target.value);
                                                setTeamSearch('');
                                            }}
                                        >
                                            <option value="">-- Select Team Event --</option>
                                            {availableTeamEvents.map((ev) => (
                                                <option key={ev.id} value={ev.id}>
                                                    {ev.name} ({ev.minTeamSize || 2}–
                                                    {ev.maxTeamSize || 4} members)
                                                </option>
                                            ))}
                                        </select>
                                    </div>

                                    {selectedTeamEventId && (
                                        <div className="space-y-2.5">
                                            <div className="flex items-center justify-between gap-2">
                                                <label className="text-[10px] font-black text-indigo-400 uppercase tracking-widest">
                                                    2. Pick Existing Team
                                                </label>
                                                <button
                                                    type="button"
                                                    onClick={() =>
                                                        loadTeamsForEvent(
                                                            selectedTeamEventId,
                                                            teamSearch
                                                        )
                                                    }
                                                    disabled={teamsLoading}
                                                    className="inline-flex items-center gap-1 text-[10px] font-bold text-slate-400 hover:text-white cursor-pointer"
                                                >
                                                    <RefreshCw
                                                        size={11}
                                                        className={
                                                            teamsLoading ? 'animate-spin' : ''
                                                        }
                                                    />
                                                    Refresh
                                                </button>
                                            </div>

                                            <div className="relative">
                                                <Search
                                                    size={14}
                                                    className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500 pointer-events-none"
                                                />
                                                <input
                                                    type="text"
                                                    value={teamSearch}
                                                    onChange={(e) => setTeamSearch(e.target.value)}
                                                    placeholder="Search team name, code, or member ID..."
                                                    className="w-full pl-9 pr-3 py-2.5 bg-slate-950 border border-slate-700 rounded-xl text-xs text-white placeholder:text-slate-600 focus:outline-none focus:border-indigo-500"
                                                />
                                            </div>

                                            {teamsError && (
                                                <p className="text-xs text-rose-400 bg-rose-500/10 border border-rose-500/20 rounded-xl p-3">
                                                    {teamsError}
                                                </p>
                                            )}

                                            {teamsLoading ? (
                                                <p className="text-xs text-slate-400 text-center py-6">
                                                    Loading teams...
                                                </p>
                                            ) : eventTeams.length === 0 ? (
                                                <div className="bg-slate-950 border border-slate-800 rounded-2xl p-5 text-center space-y-2">
                                                    <p className="text-xs text-slate-400">
                                                        No matching teams found for this event.
                                                    </p>
                                                    {participantDetails.shacklesId && (
                                                        <button
                                                            type="button"
                                                            onClick={() =>
                                                                openCreateTeamModal(
                                                                    selectedTeamEventId
                                                                )
                                                            }
                                                            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold rounded-xl cursor-pointer"
                                                        >
                                                            <Plus size={13} />
                                                            Create New Team
                                                        </button>
                                                    )}
                                                </div>
                                            ) : (
                                                <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                                                    {eventTeams.map((team) => {
                                                        const isOpen =
                                                            team.status === 'OPEN' ||
                                                            team.status === 'DRAFT';
                                                        const canJoin = isOpen && !team.is_full;
                                                        const isAdding = addingTeamId === team.id;
                                                        return (
                                                            <div
                                                                key={team.id}
                                                                className="bg-slate-950 border border-slate-800 rounded-2xl p-3.5 space-y-2"
                                                            >
                                                                <div className="flex items-start justify-between gap-2">
                                                                    <div className="min-w-0">
                                                                        <p className="text-sm font-bold text-white truncate">
                                                                            {team.name}
                                                                        </p>
                                                                        <p className="text-[11px] text-slate-400 font-mono">
                                                                            {team.team_code}
                                                                            {team.leader_name
                                                                                ? ` • Lead: ${team.leader_name}`
                                                                                : ''}
                                                                        </p>
                                                                    </div>
                                                                    <span
                                                                        className={`text-[10px] font-black px-2 py-0.5 rounded-full shrink-0 ${
                                                                            canJoin
                                                                                ? 'bg-emerald-500/20 text-emerald-300'
                                                                                : 'bg-slate-800 text-slate-400'
                                                                        }`}
                                                                    >
                                                                        {team.member_count}/
                                                                        {team.max_size}{' '}
                                                                        {canJoin
                                                                            ? 'OPEN'
                                                                            : team.is_full
                                                                              ? 'FULL'
                                                                              : team.status}
                                                                    </span>
                                                                </div>

                                                                {team.members?.length > 0 && (
                                                                    <div className="flex flex-wrap gap-1">
                                                                        {team.members.map((m) => (
                                                                            <span
                                                                                key={m.user_id}
                                                                                className="text-[10px] bg-slate-900 border border-slate-800 text-slate-300 px-2 py-0.5 rounded-md"
                                                                            >
                                                                                {m.shackles_id ||
                                                                                    m.name}
                                                                            </span>
                                                                        ))}
                                                                    </div>
                                                                )}

                                                                {canJoin ? (
                                                                    <button
                                                                        type="button"
                                                                        onClick={() =>
                                                                            handleAddToTeam(team)
                                                                        }
                                                                        disabled={
                                                                            Boolean(addingTeamId)
                                                                        }
                                                                        className="w-full flex items-center justify-center gap-1.5 py-2 bg-indigo-600 hover:bg-indigo-500 disabled:bg-slate-800 text-white rounded-xl text-xs font-black uppercase tracking-wider transition cursor-pointer"
                                                                    >
                                                                        <UserPlus size={14} />
                                                                        {isAdding
                                                                            ? 'Adding...'
                                                                            : `Add to ${team.name}`}
                                                                    </button>
                                                                ) : (
                                                                    <div className="w-full flex items-center justify-center gap-1.5 py-1.5 bg-slate-900 text-slate-500 rounded-xl text-[11px] font-bold uppercase tracking-wider">
                                                                        <Lock size={12} />
                                                                        {team.is_full
                                                                            ? 'Team Full'
                                                                            : `Team ${team.status}`}
                                                                    </div>
                                                                )}
                                                            </div>
                                                        );
                                                    })}
                                                </div>
                                            )}
                                        </div>
                                    )}
                                </>
                            )}
                        </div>
                    )}

                    <button
                        type="button"
                        onClick={resetAll}
                        className="w-full py-2.5 text-xs font-bold text-slate-400 hover:text-white border border-slate-800 rounded-xl transition cursor-pointer"
                    >
                        Cancel &amp; Scan Another
                    </button>
                </div>
            )}

            {/* Control Hub */}
            <div className="p-5 space-y-4 bg-slate-900 border-t border-slate-800">
                {/* Feedback Display */}
                <div
                    className={`relative p-4 rounded-2xl border transition-all duration-300 overflow-hidden ${getFeedbackStyles()}`}
                >
                    <div className="relative flex flex-col items-center justify-center min-h-[48px]">
                        <p className="text-[9px] font-bold uppercase tracking-[0.3em] mb-1 opacity-60">
                            System Status
                        </p>
                        <p className="text-xs font-black tracking-widest text-center uppercase break-words leading-relaxed">
                            {feedback.message}
                        </p>
                    </div>
                </div>

                {/* Manual / USB Scanner Fallback */}
                <div>
                    <button
                        type="button"
                        onClick={() => setShowManual((prev) => !prev)}
                        className="w-full flex items-center justify-center gap-1.5 text-[10px] font-bold text-slate-500 hover:text-slate-300 uppercase tracking-widest transition cursor-pointer"
                    >
                        <Keyboard size={13} />
                        {showManual ? 'Hide Manual / USB Input' : 'Manual / USB Scanner Input'}
                    </button>
                    {showManual && (
                        <form onSubmit={handleManualSubmit} className="mt-3 flex gap-2">
                            <input
                                type="text"
                                placeholder="Paste QR payload..."
                                value={manualInput}
                                onChange={(e) => setManualInput(e.target.value)}
                                className="flex-1 bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs font-mono text-white placeholder:text-slate-600 focus:outline-none focus:border-blue-500"
                            />
                            <button
                                type="submit"
                                disabled={isPaused}
                                className="px-4 py-2 bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white text-[10px] font-black uppercase tracking-widest rounded-xl cursor-pointer"
                            >
                                Go
                            </button>
                        </form>
                    )}
                </div>
            </div>

            {/* Team Creation Modal */}
            {showTeamModal && participantDetails && (
                <div className="fixed inset-0 bg-slate-950/90 backdrop-blur-sm flex items-center justify-center p-4 z-50">
                    <div className="bg-slate-900 border border-slate-800 rounded-[2.5rem] shadow-2xl p-8 max-w-md w-full relative">
                        <button
                            type="button"
                            onClick={() => {
                                setShowTeamModal(false);
                                setTeamName('');
                                setTeamMembers([]);
                            }}
                            className="absolute top-6 right-6 text-slate-500 hover:text-white transition-colors cursor-pointer"
                        >
                            <X size={24} />
                        </button>

                        <div className="mb-8">
                            <h3 className="text-2xl font-black text-white tracking-tight mb-2 uppercase">
                                Create Team
                            </h3>
                            <p className="text-xs font-bold text-slate-500 tracking-widest uppercase">
                                {participantDetails.userName} · {participantDetails.shacklesId}
                            </p>
                        </div>

                        <div className="space-y-6 mb-10">
                            <div>
                                <label className="text-[10px] font-black text-slate-500 tracking-widest uppercase block mb-2 ml-1">
                                    Team Designation
                                </label>
                                <input
                                    type="text"
                                    placeholder="E.G. THE VINTAGE CREW"
                                    value={teamName}
                                    onChange={(e) => setTeamName(e.target.value)}
                                    className="w-full px-5 py-4 bg-slate-950 border border-slate-800 rounded-2xl focus:outline-none focus:ring-2 focus:ring-blue-500 text-white font-bold text-sm tracking-wide"
                                />
                            </div>

                            <div>
                                <label className="text-[10px] font-black text-slate-500 tracking-widest uppercase block mb-2 ml-1">
                                    Member Shackles IDs
                                </label>
                                <div className="space-y-3 max-h-48 overflow-y-auto pr-2">
                                    {teamMembers.map((id, index) => (
                                        <div key={index} className="relative">
                                            <input
                                                type="text"
                                                placeholder={`MEMBER ${index + 1} ID`}
                                                value={id}
                                                onChange={(e) => {
                                                    const next = [...teamMembers];
                                                    next[index] = e.target.value;
                                                    setTeamMembers(next);
                                                }}
                                                className="w-full px-5 py-4 bg-slate-950 border border-slate-800 rounded-2xl focus:outline-none focus:ring-2 focus:ring-blue-500 text-white font-bold text-sm tracking-wide"
                                            />
                                            <div className="absolute right-4 top-1/2 -translate-y-1/2 opacity-20">
                                                <Users size={16} />
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        </div>

                        <div className="flex flex-col gap-3">
                            <button
                                type="button"
                                onClick={() => handleCreateTeam('LOCKED')}
                                disabled={teamLoading}
                                className="w-full bg-blue-600 hover:bg-blue-500 disabled:bg-slate-800 text-white font-black py-4 rounded-2xl transition-all shadow-lg shadow-blue-900/20 text-xs tracking-widest uppercase cursor-pointer"
                            >
                                {teamLoading ? 'PROCESSING...' : 'FINALIZE REGISTRATION'}
                            </button>
                            <button
                                type="button"
                                onClick={() => handleCreateTeam('OPEN')}
                                disabled={teamLoading}
                                className="w-full bg-slate-800 hover:bg-slate-700 disabled:bg-slate-900 text-slate-300 font-black py-4 rounded-2xl transition-all text-xs tracking-widest uppercase cursor-pointer"
                            >
                                {teamLoading ? '...' : 'SAVE AS DRAFT'}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
