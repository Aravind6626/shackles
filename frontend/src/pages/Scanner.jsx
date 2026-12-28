import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ChevronLeft, Info } from 'lucide-react';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import ScannerWidget from '../components/features/scanner/ScannerWidget';
import EventAttendanceScanner from '../components/features/scanner/EventAttendanceScanner';
import KitDistributionScanner from '../components/features/scanner/KitDistributionScanner';

export default function Scanner({ initialMode = 'general' }) {
    const [searchParams] = useSearchParams();
    const { isAdmin } = useAuth();
    const eventId = searchParams.get('eventId') || '';
    const isKitMode = initialMode === 'kit';

    const [eventName, setEventName] = useState('');
    const [eventError, setEventError] = useState('');
    const [loadingEvent, setLoadingEvent] = useState(Boolean(eventId) && !isKitMode);

    useEffect(() => {
        if (!eventId || isKitMode) return;
        let active = true;
        api.getEvent(eventId)
            .then((ev) => {
                if (active) {
                    setEventName(ev?.name || 'Event');
                    setEventError('');
                }
            })
            .catch(() => {
                if (active) setEventError('Event not found');
            })
            .finally(() => {
                if (active) setLoadingEvent(false);
            });
        return () => {
            active = false;
        };
    }, [eventId, isKitMode]);

    // ── Kit Distribution Mode (/admin/scanner/kit) ──
    if (isKitMode) {
        return (
            <div className="relative max-w-4xl mx-auto px-4 py-6 sm:py-10">
                <div className="mb-8 flex items-center justify-between">
                    <Link
                        to={isAdmin ? '/admin/kit-distribution' : '/staff/volunteerDashboard'}
                        className="group flex items-center gap-2 text-slate-500 hover:text-blue-600 font-bold transition-all text-sm"
                    >
                        <div className="p-2 rounded-xl bg-white shadow-sm border border-slate-200 group-hover:border-blue-200 transition-all">
                            <ChevronLeft size={18} />
                        </div>
                        {isAdmin ? 'Back to Kit Distribution' : 'Back to Dashboard'}
                    </Link>

                    <div className="flex items-center gap-2 px-4 py-2 bg-white rounded-2xl shadow-sm border border-slate-200 text-slate-600 text-xs font-bold uppercase tracking-widest">
                        <div className="w-2 h-2 bg-green-500 rounded-full animate-pulse" />
                        System Online
                    </div>
                </div>

                <div className="mb-10 text-center sm:text-left">
                    <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-blue-600/10 text-blue-700 text-[10px] font-black uppercase tracking-[0.2em] mb-4">
                        Operations Center
                    </div>
                    <h1 className="text-4xl sm:text-5xl font-black text-slate-900 tracking-tight mb-4">
                        Kit <span className="text-blue-600">Distribution</span>
                    </h1>
                    <p className="text-slate-500 text-base sm:text-lg max-w-xl leading-relaxed">
                        Scan participant QR codes to verify their registration and issue symposium
                        kits. Ensure all items are included before confirming.
                    </p>
                </div>

                <div className="mb-8 p-5 bg-indigo-50/70 border border-indigo-100 rounded-3xl flex items-start gap-4">
                    <div className="p-2 bg-indigo-600 rounded-xl text-white shadow-lg shadow-indigo-200 shrink-0">
                        <Info size={20} />
                    </div>
                    <div>
                        <h4 className="font-bold text-indigo-900 mb-1">Operational Protocol</h4>
                        <p className="text-indigo-700/80 text-sm leading-relaxed">
                            Verify the participant&apos;s identity in the results card before
                            clicking <span className="font-bold">ISSUE KIT NOW</span>. Once issued,
                            the status cannot be reversed via this terminal.
                        </p>
                    </div>
                </div>

                <KitDistributionScanner />

                <div className="mt-12 text-center">
                    <p className="text-slate-400 text-xs font-medium tracking-widest uppercase">
                        Shackles Logistics Terminal &bull; 2026 Edition
                    </p>
                </div>
            </div>
        );
    }

    // ── Event-Specific Attendance Mode (/admin/scanner?eventId=...) ──
    if (eventId) {
        if (loadingEvent) {
            return (
                <div className="min-h-[60vh] flex items-center justify-center">
                    <p className="text-sm text-gray-500">Loading event scanner...</p>
                </div>
            );
        }
        if (eventError) {
            return (
                <div className="min-h-[60vh] flex items-center justify-center p-4">
                    <div className="bg-white rounded-2xl border border-gray-200 p-8 text-center shadow-sm">
                        <p className="text-red-600 font-semibold">{eventError}</p>
                        <Link
                            to={isAdmin ? '/admin/adminDashboard' : '/staff/coordinatorDashboard'}
                            className="inline-block mt-4 text-sm text-blue-600 hover:underline"
                        >
                            Back to Dashboard
                        </Link>
                    </div>
                </div>
            );
        }
        return (
            <div className="py-6 sm:py-10 px-2">
                <EventAttendanceScanner eventId={eventId} eventName={eventName} />
            </div>
        );
    }

    // ── Generic Admin Scanner Mode (/admin/scanner) ──
    return (
        <div className="min-h-[70vh] flex flex-col items-center justify-center py-6 sm:py-10 px-2">
            <div className="max-w-lg w-full">
                <h1 className="text-3xl font-bold text-gray-900 text-center mb-2">QR Scanner</h1>
                <p className="text-gray-500 text-center mb-8">
                    Choose a mode to distribute kits, mark attendance, register events, or add
                    participants to existing teams.
                </p>
                <ScannerWidget />
            </div>
        </div>
    );
}
