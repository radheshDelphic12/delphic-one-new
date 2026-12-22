import { useMemo, useState } from 'react';
import { DndContext, DragOverlay, DraggableCard, DroppableColumn, usePipelineSensors } from '../pipeline/pipelineDnd.jsx';
import { LEAD_STAGE, stageLabel } from '../../lib/delphicone/leadStages.js';
import { rupees } from './ui.jsx';

// Delphic One > Leads > Board: the same kanban as Delphic Global's lead pipeline. One column per stage; drag a card to move the lead (the page asks for what the
// move needs: a reason for Not active, a reason to reactivate, the customer details for Active). A card with no activity for a week is marked Stuck.
export default function LeadBoard({ leads, canMove, onOpen, onMove }) {
  const sensors = usePipelineSensors();
  const [active, setActive] = useState(null);
  const [overId, setOverId] = useState(null);
  const byStage = useMemo(() => {
    const m = Object.fromEntries(Object.keys(LEAD_STAGE).map((s) => [s, []]));
    for (const l of leads) (m[l.stage] || (m[l.stage] = [])).push(l);
    return m;
  }, [leads]);

  function end(event) {
    const lead = event.active.data.current?.lead;
    const to = event.over?.id;
    setActive(null); setOverId(null);
    if (lead && to && to !== lead.stage) onMove(lead, to);
  }

  return (
    <DndContext sensors={sensors} onDragStart={(e) => setActive(e.active.data.current?.lead || null)} onDragOver={(e) => setOverId(e.over?.id || null)} onDragEnd={end} onDragCancel={() => { setActive(null); setOverId(null); }}>
      <div className="flex gap-3 overflow-x-auto pb-2" data-testid="lead-board">
        {Object.keys(LEAD_STAGE).map((stage) => (
          <section key={stage} className="flex w-60 shrink-0 flex-col rounded-xl border border-tertiary-200 bg-tertiary-50/40" data-testid={`board-col-${stage}`}>
            <header className="flex items-center justify-between border-b border-tertiary-100 px-3 py-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-tertiary-600">{stageLabel(stage)}</h3>
              <span className="rounded-full bg-white px-2 py-0.5 text-xs font-medium tabular-nums text-tertiary-700">{byStage[stage].length}</span>
            </header>
            <DroppableColumn id={stage} isOver={overId === stage} className="max-h-[calc(100vh-18rem)]">
              {byStage[stage].map((l) => (
                <DraggableCard key={l.id} id={l.id} disabled={!canMove || l.stage === 'won'} data={{ lead: l, stage: l.stage }}>
                  {({ isDragging }) => (
                    <button type="button" onClick={() => onOpen(l)} data-testid="board-card" className={`w-full rounded-lg border border-tertiary-200 bg-white p-2.5 text-left shadow-sm hover:border-primary-300 ${isDragging ? 'opacity-40 ring-2 ring-primary-300' : ''}`}>
                      <div className="truncate text-sm font-semibold text-tertiary-900">{l.company_name}</div>
                      <div className="truncate text-[11px] text-tertiary-500">{[l.contact_name, l.contact_phone].filter(Boolean).join(' · ') || 'No contact'}</div>
                      <div className="mt-1 flex flex-wrap items-center gap-1 text-[11px] text-tertiary-600">
                        <span>{l.bda_name || 'No BDA'}</span><span aria-hidden="true">→</span><span>{l.sales_name || 'No Sales'}</span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
                        <span className="tabular-nums text-tertiary-700">{rupees(l.expected_value)}</span>
                        {l.is_stuck && <span className="rounded bg-warning-50 px-1.5 py-0.5 font-medium text-warning-700">Stuck</span>}
                        {l.followup_due && <span className="rounded bg-danger-50 px-1.5 py-0.5 font-medium text-danger-700">Follow-up due</span>}
                        {l.is_locked && <span className="rounded bg-tertiary-100 px-1.5 py-0.5 font-medium text-tertiary-600">Locked</span>}
                      </div>
                    </button>
                  )}
                </DraggableCard>
              ))}
              {byStage[stage].length === 0 && <p className="px-2 py-6 text-center text-xs text-tertiary-400">Drop here</p>}
            </DroppableColumn>
          </section>
        ))}
      </div>
      <DragOverlay>{active ? <div className="w-56 rounded-lg border border-primary-200 bg-white p-2.5 shadow-lg"><div className="text-sm font-semibold text-tertiary-900">{active.company_name}</div></div> : null}</DragOverlay>
    </DndContext>
  );
}
