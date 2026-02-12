import { EmailMessage } from "cloudflare:email";

const allowedOrigins = [
  "https://civicactions.com",
];

async function verifyTurnstileToken(secret, token) {
  const verifyResponse = await fetch(
	"https://challenges.cloudflare.com/turnstile/v0/siteverify",
	{
	  method: "POST",
	  headers: { "Content-Type": "application/x-www-form-urlencoded" },
	  body: new URLSearchParams({ secret, response: token }),
	}
  );

  const verifyResult = await verifyResponse.json();
  console.log("Turnstile verification result:", verifyResult);
  return verifyResult.success;
}

export default {
  async fetch(request, env) {
	const url = new URL(request.url);
	const origin = request.headers.get("Origin");

	console.log(`Received request from origin: ${origin}`);

	// Debug logging (remove later if desired)
	console.log(`FROM_EMAIL: ${env.FROM_EMAIL}`);
	console.log(`DESTINATION_EMAIL: ${env.DESTINATION_EMAIL}`);

	// Handle CORS preflight
	if (request.method === "OPTIONS") {
	  const responseHeaders = new Headers();
	  responseHeaders.set(
		"Access-Control-Allow-Origin",
		allowedOrigins.includes(origin) ? origin : "*"
	  );
	  responseHeaders.set("Access-Control-Allow-Methods", "POST, OPTIONS");
	  responseHeaders.set("Access-Control-Allow-Headers", "Content-Type");

	  return new Response(null, {
		headers: responseHeaders,
		status: 204,
	  });
	}

	if (request.method === "POST" && url.pathname === "/api/contact") {
	  if (!allowedOrigins.includes(origin)) {
		console.warn(`Origin not allowed: ${origin}`);
		return new Response("Origin not allowed", { status: 403 });
	  }

	  try {
		const {
		  name,
		  email,
		  company,
		  message,
		  "cf-turnstile-response": turnstileResponse,
		} = await request.json();

		if (!name || !email || !company || !message || !turnstileResponse) {
		  console.error("Missing required fields");
		  return new Response("Missing required fields", { status: 400 });
		}

		// Verify Turnstile
		const turnstileSuccess = await verifyTurnstileToken(
		  env.CLOUDFLARE_TURNSTILE_SECRET_KEY,
		  turnstileResponse
		);

		if (!turnstileSuccess) {
		  console.warn("Invalid Turnstile token");
		  return new Response("Invalid Turnstile token", { status: 403 });
		}

		// Cloudflare geo info
		const ip = request.headers.get("cf-connecting-ip");
		const country = request.cf?.country || "N/A";
		const region = request.cf?.region || "N/A";
		const city = request.cf?.city || "N/A";
		const timezone = request.cf?.timezone || "N/A";

		// Email body
		const messageContent = `Name: ${name}
Email: ${email}
Company: ${company}
Message: ${message}

IP Address: ${ip}
Country: ${country}
Region: ${region}
City: ${city}
Timezone: ${timezone}`;

		// Raw RFC822 email
		const rawEmail = `Subject: DKAN Contact Form Submission from ${name}
From: CivicLabs <${env.FROM_EMAIL}>
To: ${env.DESTINATION_EMAIL}
Content-Type: text/plain; charset=utf-8

${messageContent}`;

		const emailMessage = new EmailMessage(
		  env.FROM_EMAIL,
		  env.DESTINATION_EMAIL,
		  rawEmail
		);

		await env.SEB.send(emailMessage);

		const responseHeaders = new Headers();
		responseHeaders.set("Access-Control-Allow-Origin", origin);

		return new Response("Form submission successful", {
		  headers: responseHeaders,
		  status: 200,
		});
	  } catch (error) {
		console.error(`Error occurred: ${error.message}`);
		console.error("Error stack trace:", error.stack);

		return new Response(`Error: ${error.message}`, { status: 500 });
	  }
	}

	return new Response("Not Found", { status: 404 });
  },
};
