export async function verifyTurnstile(
	token: string,
	remoteIp: string | null,
	secret: string,
	log?: (msg: unknown) => void
): Promise<{ ok: boolean; codes: string[]; status: number }> {
	if (!token) return { ok: false, codes: ['missing_token'], status: 0 };

	const body = new URLSearchParams();
	body.set('secret', secret);
	body.set('response', token);
	if (remoteIp) body.set('remoteip', remoteIp);

	const resp = await fetch(
		'https://challenges.cloudflare.com/turnstile/v0/siteverify',
		{ method: 'POST', body }
	);

	const text = await resp.text();
	let parsed: any = {};
	try {
		parsed = JSON.parse(text);
	} catch {}

	const out = {
		ok: parsed?.success === true,
		codes: parsed?.['error-codes'] || [],
		status: resp.status
	};

	log?.({ TURNSTILE: out });
	return out;
}
