import { verifyTurnstile } from './turnstile';

export default {
	async fetch(req: Request, env: Env): Promise<Response> {
		const url = new URL(req.url);

		if (req.method === 'OPTIONS') {
			return cors(new Response(null, { status: 204 }), req);
		}

		if (url.pathname === '/api/contact' && req.method === 'POST') {
			return cors(await handleContact(req, env), req);
		}

		if (url.pathname === '/api/health') {
			return cors(json({ ok: true }), req);
		}

		return new Response('Not found', { status: 404 });
	},
} satisfies ExportedHandler<Env>;

async function handleContact(req: Request, env: Env) {
	let data: any = {};
	try {
		data = await req.json();
	} catch {
		return json({ error: 'invalid_json' }, 400);
	}

	const name = String(data.name || '').trim();
	const email = String(data.email || '').trim().toLowerCase();
	const message = String(data.message || '').trim();
	const turnstile = String(
		data['cf-turnstile-response'] ||
		data.turnstile_token ||
		''
	).trim();

	if (!email) return json({ error: 'missing_email' }, 400);
	if (!message) return json({ error: 'missing_message' }, 400);

	const ip =
		req.headers.get('CF-Connecting-IP') ||
		req.headers.get('x-forwarded-for') ||
		'';

	// Turnstile verification
	const v = await verifyTurnstile(
		turnstile,
		ip,
		env.CF_TURNSTILE_SECRET_KEY,
		console.log
	);

	if (!v.ok) {
		return json({ error: 'turnstile_failed', codes: v.codes }, 400);
	}

	const payload = {
		name,
		email,
		message,
		ip,
		user_agent: req.headers.get('user-agent'),
		timestamp: new Date().toISOString(),
	};

	// Fire-and-forget notifications
	await Promise.all([
		sendSlack(env, payload),
		sendEmail(env, payload),
	]);

	return json({ ok: true });
}

async function sendSlack(env: Env, payload: any) {
	const text = [
		'📬 *New CivicActions Contact Form*',
		`*From:* ${payload.name || '(no name)'} <${payload.email}>`,
		'',
		'*Message:*',
		payload.message,
		'',
		`IP: ${payload.ip}`,
	].join('\n');

	await fetch(env.SLACK_WEBHOOK_URL, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ text }),
	});
}

async function sendEmail(env: Env, payload: any) {
	const messageId = `<${crypto.randomUUID()}@civicactions.com>`;

	const raw =
		`From: CivicActions Website <${env.CONTACT_FROM}>\r\n` +
		`To: contact@civicactions.com\r\n` +
		`Reply-To: ${payload.name || ''} <${payload.email}>\r\n` +
		`Subject: New Contact Form Submission\r\n` +
		`Message-ID: ${messageId}\r\n` +
		`Date: ${new Date().toUTCString()}\r\n` +
		`MIME-Version: 1.0\r\n` +
		`Content-Type: text/plain; charset=utf-8\r\n\r\n` +
		`From: ${payload.name || '(no name)'} <${payload.email}>\n\n` +
		`Message:\n${payload.message}\n\n` +
		`IP: ${payload.ip}\n` +
		`UA: ${payload.user_agent}\n`;

	const EmailMessage = (globalThis as any).EmailMessage;
	const msg = new EmailMessage(
		env.CONTACT_FROM,
		'contact@civicactions.com',
		raw
	);

	await env.EMAIL.send(msg);
}

function json(obj: any, status = 200) {
	return new Response(JSON.stringify(obj), {
		status,
		headers: { 'content-type': 'application/json' },
	});
}

function cors(r: Response, req: Request) {
	const h = new Headers(r.headers);
	h.set('Access-Control-Allow-Origin', req.headers.get('origin') || '*');
	h.set('Access-Control-Allow-Headers', 'content-type');
	h.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
	return new Response(r.body, { status: r.status, headers: h });
}

export interface Env {
	CF_TURNSTILE_SECRET_KEY: string;
	SLACK_WEBHOOK_URL: string;
	CONTACT_FROM: string;
	EMAIL: { send: (m: unknown) => Promise<void> };
}
