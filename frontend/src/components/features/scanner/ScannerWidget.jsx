import { useEffect, useRef, useState, useCallback } from 'react';
import { Scanner } from '@yudiel/react-qr-scanner';
import { CheckCircle2, UserPlus, X, Users, Keyboard } from 'lucide-react';
import { api } from '../../../api/client';

export default function ScannerWidget({ eventId, stationId = 'WEB_SCANNER' }) {
    const [operationType, setOperationType] = useState('ATTENDANCE');
    const operationTypeRef = useRef('ATTENDANCE');
    const [feedback, setFeedback] = useState({ type: 'idle', message: 'AWAITING INPUT...' });
    const [isPaused, setIsPaused] = useState(false);

    // Interactive participant panel (Admin generic attendance mode)
    const [participantDetails, setParticipantDetails] = useState(null);
    const [selectedAttendanceEvent, setSelectedAttendanceEvent] = useState('');
    const [selectedRegisterEvent, setSelectedRegisterEvent] = useState('');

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

    const resetAll = useCallback(() => {
        if (resetTimerRef.current) {
            clearTimeout(resetTimerRef.current);
            resetTimerRef.current = null;
        }
        setParticipantDetails(null);
        setSelectedAttendanceEvent('');
        setSelectedRegisterEvent('');
        setShowTeamModal(false);
        setTeamName('');
        setTeamMembers([]);
        setTeamEventId('');
        setManualInput('');
        setFeedback({ type: 'idle', message: 'AWAITING INPUT...' });
        setIsPaused(false);
    }, []);

    const scheduleReset = useCallback(
        (ms = 2500) => {
            if (resetTimerRef.current) clearTimeout(resetTimerRef.current);
            resetTimerRef.current = setTimeout(() => {
                setFeedback({ type: 'idle', message: 'AWAITING INPUT...' });
                setIsPaused(false);
            }, ms);
        },
        []
    );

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

                // Direct KIT mode: issue immediately on scan
                if (operationTypeRef.current === 'KIT') {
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
                if (eventId) {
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

                // Generic Admin interactive mode — show dropdown overlay
                setFeedback({ type: 'success', message: 'PARTICIPANT FOUND' });
                setParticipantDetails({
                    userId: user.id,
                    userName: `${user.first_name || ''} ${user.last_name || ''}`.trim() || 'PARTICIPANT',
                    shacklesId: user.shackles_id || '',
                    registeredEvents: (decoded.registrations || []).map((r) => ({
                        id: r.event_id,
                        name: r.event_name,
                        type: r.event_type || 'OTHER',
                        attended: Boolean(r.attended),
                    })),
                    availableEvents: (decoded.available_events || []).map((ev) => ({
                        id: ev.id,
                        name: ev.name,
                        type: ev.type || 'OTHER',
                        participationMode: ev.participation_mode,
                        minTeamSize: ev.team_min_size,
                        maxTeamSize: ev.team_max_size,
                    })),
                });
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

    const handleMarkAttendance = async () => {
        if (!selectedAttendanceEvent || !participantDetails?.userId) return;
        const userId = participantDetails.userId;
        setParticipantDetails(null);
        setFeedback({ type: 'processing', message: 'MARKING ATTENDANCE...' });
        try {
            const res = await api.markAttendance({
                user_id: userId,
                event_id: selectedAttendanceEvent,
                station_id: stationId || 'WEB_SCANNER',
                operation_id: `att-${userId}-${selectedAttendanceEvent}-${Date.now()}`,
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

    const handleRegister = async () => {
        if (!selectedRegisterEvent || !participantDetails?.shacklesId) return;
        const selectedEvent = participantDetails.availableEvents.find(
            (ev) => ev.id === selectedRegisterEvent
        );
        if (!selectedEvent) return;

        if (selectedEvent.participationMode === 'TEAM') {
            setTeamEventId(selectedRegisterEvent);
            setTeamMembers(new Array(Math.max(1, (selectedEvent.maxTeamSize || 2) - 1)).fill(''));
            setShowTeamModal(true);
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
        } catch (err) {
            setFeedback({
                type: 'error',
                message: (err?.message || 'TEAM CREATION FAILED').toUpperCase(),
            });
        } finally {
            setTeamLoading(false);
        }
        resetTimerRef.current = setTimeout(resetAll, 2500);
    };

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
        <div className="flex flex-col w-full max-w-md mx-auto bg-slate-900 shadow-2xl rounded-3xl overflow-hidden border border-slate-800">
            {/* Terminal Header */}
            <div className="flex items-center justify-between px-6 py-4 bg-slate-950 border-b border-slate-800">
                <div className="flex items-center gap-3">
                    <div className="flex gap-1.5">
                        <div className="w-2.5 h-2.5 rounded-full bg-rose-500/50" />
                        <div className="w-2.5 h-2.5 rounded-full bg-amber-500/50" />
                        <div className="w-2.5 h-2.5 rounded-full bg-emerald-500/50" />
                    </div>
                    <span className="text-[10px] font-black text-slate-500 uppercase tracking-[0.3em]">
                        SCAN TERMINAL
                    </span>
                </div>
                <div className="flex items-center gap-2">
                    <div className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                    <span className="text-[9px] font-bold text-slate-500 tracking-widest uppercase">
                        Ready
                    </span>
                </div>
            </div>

            {/* Viewfinder Area */}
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
                    {isPaused && !participantDetails && (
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

                    {/* Admin Interactive Overlay */}
                    {isPaused && participantDetails && !showTeamModal && (
                        <div className="absolute inset-0 bg-slate-900/95 flex flex-col z-40 backdrop-blur-md p-5 overflow-y-auto">
                            <button
                                type="button"
                                onClick={resetAll}
                                className="absolute top-3 right-3 text-slate-400 hover:text-white transition-colors z-50 cursor-pointer"
                                aria-label="Close"
                            >
                                <X size={22} />
                            </button>

                            <div className="text-center mb-4 pt-2">
                                <h3 className="text-lg font-bold text-white mb-0.5">
                                    {participantDetails.userName}
                                </h3>
                                <p className="text-xs text-blue-400 font-mono">
                                    {participantDetails.shacklesId || 'NO SHACKLES ID'}
                                </p>
                            </div>

                            <div className="w-full space-y-4 text-left flex-1">
                                {participantDetails.registeredEvents.length > 0 && (
                                    <div className="space-y-2">
                                        <label className="text-[10px] font-black text-emerald-400 uppercase tracking-widest">
                                            Mark Attendance For
                                        </label>
                                        <div className="flex gap-2">
                                            <select
                                                className="flex-1 bg-slate-800 border border-slate-700 rounded-xl text-sm text-white p-2.5 outline-none focus:border-emerald-500 transition-colors"
                                                value={selectedAttendanceEvent}
                                                onChange={(e) =>
                                                    setSelectedAttendanceEvent(e.target.value)
                                                }
                                            >
                                                <option value="">-- Select Event --</option>
                                                {participantDetails.registeredEvents.map((ev) => (
                                                    <option
                                                        key={ev.id}
                                                        value={ev.id}
                                                        disabled={ev.attended}
                                                    >
                                                        {ev.name} {ev.attended ? '✓ Attended' : ''}
                                                    </option>
                                                ))}
                                            </select>
                                            <button
                                                type="button"
                                                onClick={handleMarkAttendance}
                                                disabled={!selectedAttendanceEvent}
                                                className="bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 disabled:cursor-not-allowed text-white px-3 py-2.5 rounded-xl transition-colors flex items-center justify-center cursor-pointer"
                                            >
                                                <CheckCircle2 size={18} />
                                            </button>
                                        </div>
                                    </div>
                                )}

                                {participantDetails.registeredEvents.length > 0 &&
                                    participantDetails.availableEvents.length > 0 && (
                                        <div className="flex items-center gap-3">
                                            <div className="flex-1 h-px bg-slate-700" />
                                            <span className="text-[9px] font-bold text-slate-500 uppercase tracking-widest">
                                                or
                                            </span>
                                            <div className="flex-1 h-px bg-slate-700" />
                                        </div>
                                    )}

                                {participantDetails.availableEvents.length > 0 &&
                                    participantDetails.shacklesId && (
                                        <div className="space-y-2">
                                            <label className="text-[10px] font-black text-blue-400 uppercase tracking-widest">
                                                Register For
                                            </label>
                                            <div className="flex gap-2">
                                                <select
                                                    className="flex-1 bg-slate-800 border border-slate-700 rounded-xl text-sm text-white p-2.5 outline-none focus:border-blue-500 transition-colors"
                                                    value={selectedRegisterEvent}
                                                    onChange={(e) =>
                                                        setSelectedRegisterEvent(e.target.value)
                                                    }
                                                >
                                                    <option value="">-- Select Event --</option>
                                                    {participantDetails.availableEvents.map(
                                                        (ev) => (
                                                            <option key={ev.id} value={ev.id}>
                                                                {ev.name} ({ev.type})
                                                            </option>
                                                        )
                                                    )}
                                                </select>
                                                <button
                                                    type="button"
                                                    onClick={handleRegister}
                                                    disabled={!selectedRegisterEvent}
                                                    className="bg-blue-600 hover:bg-blue-500 disabled:opacity-40 disabled:cursor-not-allowed text-white px-3 py-2.5 rounded-xl transition-colors flex items-center justify-center cursor-pointer"
                                                >
                                                    <UserPlus size={18} />
                                                </button>
                                            </div>
                                        </div>
                                    )}

                                {participantDetails.registeredEvents.length === 0 &&
                                    participantDetails.availableEvents.length === 0 && (
                                        <p className="text-center text-sm text-slate-500 py-4">
                                            No events available for this participant.
                                        </p>
                                    )}
                            </div>
                        </div>
                    )}
                </div>
            </div>

            {/* Control Hub */}
            <div className="p-6 space-y-5 bg-slate-900">
                <div className="flex bg-slate-950 p-1 rounded-2xl border border-slate-800">
                    {['ATTENDANCE', 'KIT'].map((type) => (
                        <button
                            key={type}
                            type="button"
                            onClick={() => setOperationType(type)}
                            className={`flex-1 py-3 text-[11px] font-black tracking-widest rounded-xl transition-all duration-300 cursor-pointer ${
                                operationType === type
                                    ? 'bg-slate-800 text-white shadow-lg border border-slate-700'
                                    : 'text-slate-500 hover:text-slate-400'
                            }`}
                        >
                            {type === 'ATTENDANCE' ? 'EVENT ATTENDANCE' : 'KIT LOGISTICS'}
                        </button>
                    ))}
                </div>

                {/* Feedback Display */}
                <div
                    className={`relative p-5 rounded-2xl border transition-all duration-500 overflow-hidden ${getFeedbackStyles()}`}
                >
                    <div className="relative flex flex-col items-center justify-center min-h-[60px]">
                        <p className="text-[9px] font-bold uppercase tracking-[0.3em] mb-2 opacity-60">
                            System Status
                        </p>
                        <p className="text-sm font-black tracking-widest text-center uppercase break-words leading-relaxed">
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
