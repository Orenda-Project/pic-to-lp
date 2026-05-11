/**
 * Handoff (orchestration layer)
 *
 * Receives a form submission, sends the upfront wait message in the
 * teacher's language, then enqueues a background job. Returns immediately —
 * does NOT wait for the render. The web replica is freed in ~100ms regardless
 * of render latency (4-7 min for Urdu).
 *
 * This file is the GLUE between the stack-independent core and your stack.
 * The TODOs below mark each integration point — fill them in for your queue,
 * your DB, and your messaging transport.
 */

const { buildWaitMessage } = require('./wait-message');

// TODO(your-stack): replace these stubs with your actual implementations.
// =============================================================================
// 1. QUEUE — we use AWS SQS, but anything FIFO/at-least-once works (BullMQ,
//    RabbitMQ, GCP Pub/Sub, etc). The render is the slow part (~90s English,
//    ~4 min Urdu) so it MUST run on a worker, not on the request thread.
async function enqueueRenderJob({ jobType, payload, sessionId }) {
  // Example with SQS:
  //   await SQSQueueService.queueJob('<YOUR_QUEUE_NAME>', jobType, payload);
  //
  // Example with BullMQ:
  //   await renderQueue.add(jobType, payload, { jobId: sessionId });
  throw new Error('TODO: wire enqueueRenderJob to your queue');
}

// 2. DB — we read user.preferred_language from Supabase. The system-message
//    language (preferred_language) is NOT necessarily the LP-content language
//    (formData.language) — see the comment in enqueueAndAck below.
async function loadUserPreferredLanguage(userId) {
  // Example with Supabase:
  //   const { data } = await supabase.from('<YOUR_USERS_TABLE>')
  //     .select('preferred_language').eq('id', userId).maybeSingle();
  //   return data?.preferred_language || 'en';
  return 'en';
}

// 3. DB — update the session row's status. Your equivalent of pic_lp_sessions.
async function updateSessionStatus(sessionId, status, extra = {}) {
  // Example with Supabase:
  //   await supabase.from('<YOUR_SESSIONS_TABLE>')
  //     .update({ status, ...extra }).eq('id', sessionId);
  throw new Error('TODO: wire updateSessionStatus to your DB');
}

// 4. MESSAGING — send the wait message back to the teacher. WhatsApp Cloud
//    API in our case; could be Telegram, Slack, in-app push, etc.
async function sendMessage(toPhoneOrUserId, text) {
  // Example with WhatsApp Cloud API:
  //   await WhatsAppService.sendMessage(toPhoneOrUserId, text);
  throw new Error('TODO: wire sendMessage to your messaging transport');
}

// (Optional) 5. STATS — once you have ≥10 successful renders per backend,
//    feed live p50/p90 into the wait message so it reflects YOUR real latency
//    (not our defaults).
async function getLatencyStats(_source) {
  // Example: SELECT percentile_cont(0.5) WITHIN GROUP (...) FROM lesson_plans
  // WHERE source = $1 AND created_at > now() - interval '7 days';
  return null; // null → falls back to baked-in pickBackend() defaults
}
// =============================================================================

const RENDER_JOB_TYPE = 'pic_lp_render';

/**
 * Enqueue a pic-LP render job + send the upfront wait message.
 * Returns immediately.
 *
 * @param {Object} args
 * @param {Object} args.session  - { id, user_id, ... }
 * @param {Object} args.formData - { grade, subject, topic, language }
 * @param {string} args.from     - teacher's phone / user identifier (for messaging)
 */
async function enqueueAndAck({ session, formData, from }) {
  // Mark the session as in-progress before we hand off.
  await updateSessionStatus(session.id, 'generating');

  // Two language inputs intentionally:
  //   - systemLanguage = teacher's UI language (drives wait-message COPY)
  //   - contentLanguage = LP output language (drives wait-message TIMING +
  //     downstream backend selection in kieai-client.pickBackend)
  //
  // Without this split, an English-locked teacher who generates a Sindhi LP
  // sees "~90 seconds" in English while the actual job takes ~4 minutes —
  // a 3-minute trust gap.
  let systemLanguage = 'en';
  try {
    systemLanguage = await loadUserPreferredLanguage(session.user_id);
  } catch (e) {
    console.warn('Pic-LP: user lookup soft-failed (defaulting to en)', { sessionId: session.id, error: e.message });
  }
  const contentLanguage = formData?.language || systemLanguage;

  let dbStats = null;
  try {
    dbStats = await getLatencyStats('pic_to_lp');
  } catch (e) {
    console.warn('Pic-LP latency lookup soft-failed (using baked defaults)', {
      error: e.message, sessionId: session.id,
    });
  }

  const waitText = buildWaitMessage({ systemLanguage, contentLanguage, dbStats });
  await sendMessage(from, waitText);

  const payload = {
    sessionId: session.id,
    formData,
    from,
    enqueuedAt: Date.now(),
  };

  try {
    await enqueueRenderJob({ jobType: RENDER_JOB_TYPE, payload, sessionId: session.id });
  } catch (e) {
    console.error('Pic-LP enqueue failed', { error: e.message, sessionId: session.id });
    await updateSessionStatus(session.id, 'failed', { last_error: `enqueue: ${e.message}` });
    const isRtl = ['ur', 'sd', 'pa', 'ar'].includes(contentLanguage);
    await sendMessage(from, isRtl
      ? '⚠️ معذرت، لیسن پلان بنانے میں مسئلہ آیا۔ براہ کرم دوبارہ کوشش کریں۔'
      : '⚠️ Sorry, I had trouble queueing your lesson plan. Please try again.');
    return { success: false, error: e.message };
  }

  return { success: true, queued: true };
}

module.exports = { enqueueAndAck, RENDER_JOB_TYPE };
