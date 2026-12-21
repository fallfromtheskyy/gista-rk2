/**
 * Cloudflare Worker backend for Histology RK 2 Quiz Trainer (gista-rk2)
 * Serves static assets + optional Workers AI explanation endpoint for any test question.
 */

const PRIMARY_MODEL = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
const FALLBACK_MODEL = '@cf/meta/llama-3.1-8b-instruct';

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    }
  });
}

async function callAI(env, messages) {
  if (!env.AI) throw new Error('Workers AI binding is not configured.');
  let lastErr = null;
  for (const model of [PRIMARY_MODEL, FALLBACK_MODEL]) {
    try {
      const res = await env.AI.run(model, {
        messages,
        max_tokens: 900,
        temperature: 0.3
      });
      const content =
        typeof res === 'string'
          ? res
          : res?.response || res?.choices?.[0]?.message?.content || '';
      if (content) return content;
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error('Empty AI response');
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/api/health') {
      return jsonResponse({ ok: true, ai: Boolean(env.AI) });
    }

    if (url.pathname === '/api/explain') {
      if (request.method !== 'POST') {
        return jsonResponse({ error: 'Method Not Allowed' }, 405);
      }
      try {
        const { question = '', correctAnswer = '', chosenAnswer = '', lang = 'ru' } = await request.json();
        const langInstruction =
          lang === 'kz'
            ? 'Жауапты түсінікті, нақты қазақ тілінде жаз.'
            : 'Отвечай понятно и структурно на русском языке (с переводом ключевых казахских гистологических терминов из вопроса).';

        const reply = await callAI(env, [
          {
            role: 'system',
            content: `Ты — преподаватель гистологии медицинского вуза (РК 2). Коротко, но ёмко объясни студенту, почему правильный ответ именно такой, какие морфологические признаки на гистологическом препарате это подтверждают, и дай короткую подсказку для запоминания. ${langInstruction} Используй абзацы и **жирное** выделение терминов.`
          },
          {
            role: 'user',
            content: `Сұрақ: ${question}\nДұрыс жауап: ${correctAnswer}${chosenAnswer && chosenAnswer !== correctAnswer ? `\nСтудент таңдаған жауап (қате): ${chosenAnswer}` : ''}`
          }
        ]);

        return jsonResponse({ explanation: reply.trim() });
      } catch (err) {
        console.error(JSON.stringify({ event: 'explain_error', error: String(err) }));
        return jsonResponse({ error: 'Не удалось получить объяснение ИИ. Попробуй чуть позже.' }, 500);
      }
    }

    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }
    return new Response('Static assets not configured.', { status: 404 });
  }
};
