import { who } from '@/lib/auth';
import { logged } from '@/lib/log';
import { pendingUndo, UNDO_SECONDS } from '@/lib/undo';
import UndoBar from './UndoBar';

// The undo bar for the signed-in person's latest tap (lib/undo.js), on the pages where outcomes
// are tapped. Always rendered, so the bar can say "Undone" after the record is gone.
export default async function Undo() {
  const rec = await pendingUndo(await who()).catch(logged('Undo: pendingUndo()', null));
  return (
    <UndoBar
      tap={
        rec ? { id: String(rec.activityId), label: rec.label || '', business: rec.business || '', held: rec.hello ? 'text' : rec.mail ? 'email' : '', msLeft: rec.msLeft } : null
      }
      seconds={UNDO_SECONDS}
    />
  );
}
