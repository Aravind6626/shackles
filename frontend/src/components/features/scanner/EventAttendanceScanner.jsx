import { useState, useRef } from 'react';
import { Scanner } from '@yudiel/react-qr-scanner';
import {
    AlertCircle,
    CheckCircle2,
    QrCode,
    Users,
    Plus,
    ShieldCheck,
    X,
    Keyboard,
} from 'lucide-react';
import { api } from '../../../api/client';

export default function EventAttendanceScanner({ eventId, eventName, stationId = 'event-scanner' }) {
    const [participant, setParticipant] = useState(null);
    const [event, setEvent] = useState(null);
    const [registered, setRegistered] = useState(null);
    const [attended, setAttended] = useState(false);
    const [loading, setLoading] = useState(false);
    const [message, setMessage] = useState(null);
    const [scannedToday, setScannedToday] = useState(0);
    const [showTeamModal, setShowTeamModal] = useState(false);
    const [teamMembers, setTeamMembers] = useState([]);
    const [teamName, setTeamName] = useState('');
    const [showManual, setShowManual] = useState(false);
    const [manualInput, setManualInput] = useState('');
    const scannerRef = useRef(false);
    const [scannerEnabled, setScannerEnabled] = useState(true);

    const lookupParticipant = async ({ qrData, shacklesId }) => {
        if (scannerRef.current) return;
        scannerRef.current = true;
        setScannerEnabled(false);

        try {
            setLoading(true);
            const data = await api.checkRegistrationStatus({
                event_id: eventId,
                ...(qrData ? { qr_data: qrData } : {}),
                ...(shacklesId ? { shackles_id: shacklesId } : {}),
            });
            setParticipant(data.participant || null);
            setEvent(data.event || null);
            setRegistered(Boolean(data.registered));
            setAttended(Boolean(data.attended));
            setScannedToday((prev) => prev + 1);
            setMessage(null);
            setManualInput('');
        } catch (err) {
            setMessage({
                type: 'error',
                text: err?.message || 'REGISTRATION CHECK FAILED',
            });
            scannerRef.current = false;
            setTimeout(() => setScannerEnabled(true), 2000);
        } finally {
            setLoading(false);
        }
    };

    const handleScan = (result) => {
        const raw = result?.[0]?.rawValue?.trim();
        if (!raw) return;
        lookupParticipant({ qrData: raw });
    };

    const handleManualSubmit = (e) => {
        e.preventDefault();
        const val = manualInput.trim();
        if (!val) return;
        // Short values like SH26G001 are Shackles IDs; longer strings are QR tokens
        if (val.length <= 20 && /^SH\d+/i.test(val)) {
            lookupParticipant({ shacklesId: val.toUpperCase() });
        } else {
            lookupParticipant({ qrData: val });
        }
    };

    const resetScannerState = () => {
        setParticipant(null);
        setEvent(null);
        setRegistered(null);
        setAttended(false);
    };

    const handleMarkPresent = async () => {
        if (!participant?.id) return;
        setLoading(true);
        try {
            const res = await api.markAttendance({
                user_id: participant.id,
                event_id: eventId,
                station_id: stationId,
                operation_id: `att-${participant.id}-${eventId}-${Date.now()}`,
            });
            setMessage({
                type: res.already_attended ? 'info' : 'success',
                text: res.already_attended
                    ? `${participant.name.toUpperCase()} ALREADY MARKED PRESENT`
                    : `${participant.name.toUpperCase()} MARKED PRESENT`,
            });
            resetScannerState();
        } catch (err) {
            setMessage({ type: 'error', text: err?.message || 'MARKING FAILED' });
        } finally {
            setLoading(false);
            scannerRef.current = false;
            setTimeout(() => setScannerEnabled(true), 1800);
        }
    };

    const handleRegisterForEvent = async () => {
        if (!participant || !event) return;
        if (event.participation_mode === 'TEAM') {
            setTeamMembers(new Array(Math.max(1, (event.team_max_size || 2) - 1)).fill(''));
            setShowTeamModal(true);
            return;
        }
        await registerIndividual();
    };

    const registerIndividual = async () => {
        if (!participant?.shackles_id) {
            setMessage({ type: 'error', text: 'PARTICIPANT HAS NO SHACKLES ID' });
            return;
        }
        setLoading(true);
        try {
            await api.scannerRegisterEvent({
                shackles_id: participant.shackles_id,
                event_id: eventId,
                station_id: stationId,
            });
            setMessage({
                type: 'success',
                text: `${participant.name.toUpperCase()} REGISTERED — SCAN AGAIN TO MARK ATTENDANCE`,
            });
            resetScannerState();
        } catch (err) {
            setMessage({ type: 'error', text: err?.message || 'REGISTRATION FAILED' });
        } finally {
            setLoading(false);
            scannerRef.current = false;
            setTimeout(() => setScannerEnabled(true), 2000);
        }
    };

    const handleCreateTeam = async (lockStatus) => {
        if (!participant?.shackles_id) return;
        if (!teamName.trim()) {
            setMessage({ type: 'error', text: 'TEAM NAME REQUIRED' });
            return;
        }
        const memberIds = teamMembers.map((id) => id.trim()).filter(Boolean);
        if (lockStatus === 'LOCKED' && memberIds.length < teamMembers.length) {
            const confirmLock = window.confirm('LOCK TEAM WITH VACANCIES?');
            if (!confirmLock) return;
        }

        setLoading(true);
        try {
            await api.scannerCreateTeam({
                scanned_shackles_id: participant.shackles_id,
                member_shackles_ids: memberIds,
                event_id: eventId,
                team_name: teamName.trim(),
                lock_status: lockStatus,
                station_id: stationId,
            });
            setMessage({
                type: 'success',
                text: `TEAM "${teamName.trim().toUpperCase()}" CREATED`,
            });
            resetScannerState();
            setShowTeamModal(false);
            setTeamMembers([]);
            setTeamName('');
        } catch (err) {
            setMessage({ type: 'error', text: err?.message || 'TEAM CREATION FAILED' });
        } finally {
            setLoading(false);
            scannerRef.current = false;
            setTimeout(() => setScannerEnabled(true), 2000);
        }
    };

    return (
        <div className="w-full max-w-2xl mx-auto space-y-6">
            <div className="bg-slate-900 rounded-3xl shadow-2xl border border-slate-800 overflow-hidden">
                <div className="px-6 py-4 bg-slate-950 border-b border-slate-800 flex items-center justify-between">
                    <div className="flex items-center gap-3">
                        <div className="p-2 bg-blue-600/10 rounded-lg">
                            <QrCode className="w-5 h-5 text-blue-500" />
                        </div>
                        <div>
                            <h2 className="text-xs font-black text-white tracking-widest uppercase">
                                {eventName}
                            </h2>
                            <p className="text-[9px] font-bold text-slate-500 uppercase tracking-[0.2em]">
                                Live Attendance Terminal
                            </p>
                        </div>
                    </div>
                    <div className="flex items-center gap-2 px-3 py-1 bg-emerald-500/10 rounded-full">
                        <div className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                        <span className="text-[9px] font-black text-emerald-500 tracking-wider">
                            ONLINE
                        </span>
                    </div>
                </div>

                <div className="p-6 sm:p-8">
                    {message && (
                        <div
                            className={`mb-6 p-4 rounded-2xl border flex items-center gap-3 ${
                                message.type === 'success'
                                    ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-400'
                                    : message.type === 'info'
                                      ? 'bg-amber-500/10 border-amber-500/20 text-amber-400'
                                      : 'bg-rose-500/10 border-rose-500/20 text-rose-400'
                            }`}
                        >
                            {message.type === 'success' ? (
                                <CheckCircle2 className="w-5 h-5 shrink-0" />
                            ) : (
                                <AlertCircle className="w-5 h-5 shrink-0" />
                            )}
                            <p className="text-xs font-black tracking-widest uppercase">
                                {message.text}
                            </p>
                        </div>
                    )}

                    {!participant ? (
                        <div className="space-y-4">
                            <div className="relative">
                                <div className="relative border-2 border-slate-800 bg-slate-950 rounded-3xl overflow-hidden aspect-video sm:aspect-[16/9] flex items-center justify-center">
                                    {scannerEnabled ? (
                                        <Scanner
                                            onScan={handleScan}
                                            onError={(error) => {
                                                setMessage({
                                                    type: 'error',
                                                    text:
                                                        error instanceof Error
                                                            ? error.message
                                                            : 'Camera/scanner error',
                                                });
                                            }}
                                            formats={['qr_code']}
                                            scanDelay={300}
                                            allowMultiple={false}
                                            sound={false}
                                            constraints={{ facingMode: 'environment' }}
                                            components={{ zoom: true, finder: true }}
                                            styles={{
                                                container: { width: '100%', height: '100%' },
                                                video: {
                                                    width: '100%',
                                                    height: '100%',
                                                    objectFit: 'cover',
                                                },
                                            }}
                                        />
                                    ) : (
                                        <div className="flex flex-col items-center gap-4">
                                            <div className="w-12 h-12 border-2 border-slate-800 border-t-blue-500 rounded-full animate-spin" />
                                            <p className="text-[10px] font-black text-slate-500 tracking-[0.3em] uppercase">
                                                Ready for next scan
                                            </p>
                                        </div>
                                    )}
                                    <div className="absolute inset-0 pointer-events-none border-[20px] border-slate-950/20" />
                                </div>
                            </div>

                            <div>
                                <button
                                    type="button"
                                    onClick={() => setShowManual((prev) => !prev)}
                                    className="w-full flex items-center justify-center gap-1.5 text-[10px] font-bold text-slate-500 hover:text-slate-300 uppercase tracking-widest transition cursor-pointer"
                                >
                                    <Keyboard size={13} />
                                    {showManual
                                        ? 'Hide Manual / Shackles ID Input'
                                        : 'Manual / Shackles ID Lookup'}
                                </button>
                                {showManual && (
                                    <form onSubmit={handleManualSubmit} className="mt-3 flex gap-2">
                                        <input
                                            type="text"
                                            placeholder="Enter Shackles ID (e.g. SH26G001) or QR payload..."
                                            value={manualInput}
                                            onChange={(e) => setManualInput(e.target.value)}
                                            className="flex-1 bg-slate-950 border border-slate-800 rounded-xl px-3 py-2.5 text-xs font-mono text-white placeholder:text-slate-600 focus:outline-none focus:border-blue-500"
                                        />
                                        <button
                                            type="submit"
                                            disabled={loading}
                                            className="px-4 py-2.5 bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white text-[10px] font-black uppercase tracking-widest rounded-xl cursor-pointer"
                                        >
                                            Lookup
                                        </button>
                                    </form>
                                )}
                            </div>
                        </div>
                    ) : (
                        <div className="space-y-6">
                            <div className="bg-slate-950/50 rounded-3xl border border-slate-800 p-6 relative overflow-hidden">
                                <div className="absolute top-0 right-0 p-6 opacity-5">
                                    <Users size={80} />
                                </div>
                                <div className="flex flex-col sm:flex-row justify-between gap-6 relative z-10">
                                    <div className="space-y-4">
                                        <div>
                                            <p className="text-[9px] font-black text-slate-500 tracking-[0.2em] uppercase mb-1">
                                                Full Name
                                            </p>
                                            <p className="text-xl font-black text-white tracking-tight">
                                                {participant.name}
                                            </p>
                                        </div>
                                        <div>
                                            <p className="text-[9px] font-black text-slate-500 tracking-[0.2em] uppercase mb-1">
                                                Identity Token
                                            </p>
                                            <code className="text-sm font-mono text-blue-400 bg-blue-400/5 px-2 py-1 rounded-md border border-blue-400/10">
                                                {participant.shackles_id || 'N/A'}
                                            </code>
                                        </div>
                                    </div>

                                    <div className="flex flex-col justify-end text-right">
                                        <p className="text-[9px] font-black text-slate-500 tracking-[0.2em] uppercase mb-1">
                                            Status
                                        </p>
                                        {registered ? (
                                            <div className="flex items-center gap-2 text-emerald-500 justify-end">
                                                <ShieldCheck className="w-5 h-5" />
                                                <span className="text-sm font-black tracking-widest uppercase">
                                                    {attended ? 'Attended' : 'Registered'}
                                                </span>
                                            </div>
                                        ) : (
                                            <div className="flex items-center gap-2 text-amber-500 justify-end">
                                                <AlertCircle className="w-5 h-5" />
                                                <span className="text-sm font-black tracking-widest uppercase">
                                                    Not Registered
                                                </span>
                                            </div>
                                        )}
                                    </div>
                                </div>
                            </div>

                            <div className="flex flex-col sm:flex-row gap-3">
                                {registered ? (
                                    <button
                                        type="button"
                                        onClick={handleMarkPresent}
                                        disabled={loading || attended}
                                        className="flex-1 bg-emerald-600 hover:bg-emerald-500 disabled:bg-slate-800 disabled:text-slate-400 text-white font-black py-4 px-6 rounded-2xl transition-all shadow-lg shadow-emerald-950/20 text-xs tracking-widest uppercase flex items-center justify-center gap-2 cursor-pointer"
                                    >
                                        {loading ? (
                                            <div className="w-4 h-4 border-2 border-white/20 border-t-white rounded-full animate-spin" />
                                        ) : (
                                            <CheckCircle2 className="w-4 h-4" />
                                        )}
                                        {loading
                                            ? 'PROCESSING...'
                                            : attended
                                              ? 'ALREADY MARKED PRESENT'
                                              : 'MARK ATTENDANCE'}
                                    </button>
                                ) : (
                                    <button
                                        type="button"
                                        onClick={handleRegisterForEvent}
                                        disabled={loading}
                                        className="flex-1 bg-blue-600 hover:bg-blue-500 disabled:bg-slate-800 text-white font-black py-4 px-6 rounded-2xl transition-all shadow-lg shadow-blue-950/20 text-xs tracking-widest uppercase flex items-center justify-center gap-2 cursor-pointer"
                                    >
                                        {loading ? (
                                            <div className="w-4 h-4 border-2 border-white/20 border-t-white rounded-full animate-spin" />
                                        ) : (
                                            <Plus className="w-4 h-4" />
                                        )}
                                        {loading
                                            ? 'PROCESSING...'
                                            : event?.participation_mode === 'TEAM'
                                              ? 'ON-SPOT TEAM REG'
                                              : 'ON-SPOT REGISTER'}
                                    </button>
                                )}

                                <button
                                    type="button"
                                    onClick={() => {
                                        resetScannerState();
                                        scannerRef.current = false;
                                        setScannerEnabled(true);
                                    }}
                                    className="px-8 py-4 border border-slate-800 text-slate-400 font-black rounded-2xl hover:bg-slate-800 transition-all text-xs tracking-widest uppercase cursor-pointer"
                                >
                                    CANCEL
                                </button>
                            </div>
                        </div>
                    )}
                </div>
            </div>

            <div className="flex justify-between items-center px-6">
                <p className="text-[10px] font-black text-slate-500 tracking-widest uppercase">
                    Sessions Scanned: {scannedToday}
                </p>
                <p className="text-[10px] font-black text-slate-500 tracking-widest uppercase">
                    Terminal ID: {String(eventId || '').slice(-8).toUpperCase()}
                </p>
            </div>

            {showTeamModal && event && (
                <div className="fixed inset-0 bg-slate-950/90 backdrop-blur-sm flex items-center justify-center p-4 z-50">
                    <div className="bg-slate-900 border border-slate-800 rounded-[2.5rem] shadow-2xl p-8 max-w-md w-full relative">
                        <button
                            type="button"
                            onClick={() => setShowTeamModal(false)}
                            className="absolute top-6 right-6 text-slate-500 hover:text-white transition-colors cursor-pointer"
                        >
                            <X size={24} />
                        </button>

                        <div className="mb-8">
                            <h3 className="text-2xl font-black text-white tracking-tight mb-2 uppercase">
                                Create Team
                            </h3>
                            <p className="text-xs font-bold text-slate-500 tracking-widest uppercase">
                                Team Registration Console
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
                                disabled={loading}
                                className="w-full bg-blue-600 hover:bg-blue-500 disabled:bg-slate-800 text-white font-black py-4 rounded-2xl transition-all shadow-lg shadow-blue-900/20 text-xs tracking-widest uppercase cursor-pointer"
                            >
                                {loading ? 'PROCESSING...' : 'FINALIZE REGISTRATION'}
                            </button>
                            <button
                                type="button"
                                onClick={() => handleCreateTeam('OPEN')}
                                disabled={loading}
                                className="w-full bg-slate-800 hover:bg-slate-700 disabled:bg-slate-900 text-slate-300 font-black py-4 rounded-2xl transition-all text-xs tracking-widest uppercase cursor-pointer"
                            >
                                {loading ? '...' : 'SAVE AS DRAFT'}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
