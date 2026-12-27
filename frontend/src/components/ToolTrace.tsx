'use client';

import { CheckCircle2, ShieldAlert, XCircle, Wrench } from 'lucide-react';
import { ToolTraceEntry } from '@/lib/api';

export default function ToolTrace({ traces }: { traces: ToolTraceEntry[] }) {
  if (!traces || traces.length === 0) return null;

  return (
    <div className="mb-3 rounded-2xl bg-stone-50 border border-stone-200 p-3 text-xs">
      <div className="flex items-center gap-1.5 font-semibold text-stone-600 mb-2">
        <Wrench className="w-3.5 h-3.5 text-orange-500" />
        <span>MCP Tool Execution Trace</span>
      </div>
      <div className="space-y-1.5">
        {traces.map((t, idx) => (
          <div key={`${t.step}-${idx}`} className="flex items-start gap-2">
            {t.status === 'success' ? (
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 mt-0.5 shrink-0" />
            ) : t.status === 'blocked' ? (
              <ShieldAlert className="w-3.5 h-3.5 text-amber-600 mt-0.5 shrink-0" />
            ) : (
              <XCircle className="w-3.5 h-3.5 text-red-600 mt-0.5 shrink-0" />
            )}
            <div className="flex-1 min-w-0">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono font-semibold text-stone-800">
                  {t.step}. {t.tool}
                </span>
                <span className="text-[11px] text-stone-400">{t.durationMs}ms</span>
              </div>
              <div className="text-stone-600">{t.summary}</div>
              {t.error && <div className="text-red-600 mt-0.5">{t.error}</div>}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

