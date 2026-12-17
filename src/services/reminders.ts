import {
  addDoc,
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  updateDoc,
  where,
  type QueryDocumentSnapshot,
} from 'firebase/firestore'
import { getDb } from '@/lib/firebase'
import { AppError } from '@/lib/errors'
import { completeReminderPatch, snoozeUntilDate } from '@/domain/reminders'
import { serverNow } from '@/services/users'
import { writeAudit } from '@/services/audit'
import type { Reminder } from '@/types/models'
import type { ReminderInput } from '@/domain/schemas'

const REMINDERS = 'reminders'

function mapReminder(snap: QueryDocumentSnapshot): Reminder {
  return { id: snap.id, ...(snap.data() as Omit<Reminder, 'id'>) }
}

function reminderFields(input: ReminderInput) {
  return {
    type: input.type,
    title: input.title.trim(),
    vehicleId: input.vehicleId,
    dueDate: input.dueDate,
    dueOdometerKm: input.dueOdometerKm,
    repeatEvery: input.repeatEvery,
    repeatUnit: input.repeatUnit,
    remindDaysBefore: input.remindDaysBefore,
    remindKmBefore: input.remindKmBefore,
    notes: input.notes.trim(),
  }
}

/** Live reminders (soft-deleted excluded). Ordering is the domain layer's job. */
export async function listReminders(): Promise<Reminder[]> {
  const snap = await getDocs(
    query(collection(getDb(), REMINDERS), where('deletedAt', '==', null)),
  )
  return snap.docs.map(mapReminder)
}

export async function getReminder(id: string): Promise<Reminder | null> {
  const snap = await getDoc(doc(getDb(), REMINDERS, id))
  if (!snap.exists()) return null
  return { id: snap.id, ...(snap.data() as Omit<Reminder, 'id'>) }
}

export async function createReminder(
  input: ReminderInput,
  actorUid: string,
): Promise<string> {
  const fields = reminderFields(input)
  const ref = await addDoc(collection(getDb(), REMINDERS), {
    ...fields,
    snoozedUntil: null,
    lastCompletedDate: null,
    completedAt: null,
    createdAt: serverNow(),
    updatedAt: serverNow(),
    createdBy: actorUid,
    deletedAt: null,
  })
  await writeAudit({
    actorUid,
    action: 'reminder.create',
    collection: REMINDERS,
    docId: ref.id,
    after: fields,
  })
  return ref.id
}

export async function updateReminder(
  id: string,
  input: ReminderInput,
  actorUid: string,
): Promise<void> {
  const existing = await getReminder(id)
  if (!existing) throw new AppError('not_found')
  const fields = reminderFields(input)
  await updateDoc(doc(getDb(), REMINDERS, id), {
    ...fields,
    updatedAt: serverNow(),
  })
  await writeAudit({
    actorUid,
    action: 'reminder.update',
    collection: REMINDERS,
    docId: id,
    before: existing,
    after: fields,
  })
}

/** Soft delete, consistent with loans/transactions/logs. */
export async function softDeleteReminder(id: string, actorUid: string): Promise<void> {
  const existing = await getReminder(id)
  if (!existing) throw new AppError('not_found')
  await updateDoc(doc(getDb(), REMINDERS, id), {
    deletedAt: serverNow(),
    updatedAt: serverNow(),
  })
  await writeAudit({
    actorUid,
    action: 'reminder.delete',
    collection: REMINDERS,
    docId: id,
    before: existing,
  })
}

/**
 * "Done": a repeating reminder is rescheduled to its next occurrence, a
 * one-off is completed. Returns true when it was rescheduled.
 */
export async function completeReminder(
  reminder: Reminder,
  today: string,
  latestOdometerKm: number | null,
  actorUid: string,
): Promise<boolean> {
  const patch = completeReminderPatch(reminder, today, latestOdometerKm)
  await updateDoc(doc(getDb(), REMINDERS, reminder.id), {
    dueDate: patch.dueDate,
    dueOdometerKm: patch.dueOdometerKm,
    snoozedUntil: null,
    lastCompletedDate: patch.lastCompletedDate,
    completedAt: patch.completed ? serverNow() : null,
    updatedAt: serverNow(),
  })
  await writeAudit({
    actorUid,
    action: patch.completed ? 'reminder.complete' : 'reminder.reschedule',
    collection: REMINDERS,
    docId: reminder.id,
    before: reminder,
    after: patch,
  })
  return !patch.completed
}

/** Snooze hides the reminder until the given number of days from today. */
export async function snoozeReminder(
  reminder: Reminder,
  today: string,
  days: number,
  actorUid: string,
): Promise<string> {
  const until = snoozeUntilDate(today, days)
  await updateDoc(doc(getDb(), REMINDERS, reminder.id), {
    snoozedUntil: until,
    updatedAt: serverNow(),
  })
  await writeAudit({
    actorUid,
    action: 'reminder.snooze',
    collection: REMINDERS,
    docId: reminder.id,
    before: reminder,
    after: { snoozedUntil: until },
  })
  return until
}

export async function unsnoozeReminder(
  reminder: Reminder,
  actorUid: string,
): Promise<void> {
  await updateDoc(doc(getDb(), REMINDERS, reminder.id), {
    snoozedUntil: null,
    updatedAt: serverNow(),
  })
  await writeAudit({
    actorUid,
    action: 'reminder.unsnooze',
    collection: REMINDERS,
    docId: reminder.id,
    before: reminder,
  })
}

/** Bring a completed reminder back (undo for an accidental Done). */
export async function reopenReminder(
  reminder: Reminder,
  actorUid: string,
): Promise<void> {
  await updateDoc(doc(getDb(), REMINDERS, reminder.id), {
    completedAt: null,
    snoozedUntil: null,
    updatedAt: serverNow(),
  })
  await writeAudit({
    actorUid,
    action: 'reminder.reopen',
    collection: REMINDERS,
    docId: reminder.id,
    before: reminder,
  })
}
