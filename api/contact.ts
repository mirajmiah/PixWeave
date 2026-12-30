export const config = {
  runtime: 'edge',
};

const DEFAULT_RECIPIENT = 'mirajmiah964@gmail.com';

export default async function handler(req: Request): Promise<Response> {
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ success: false, message: 'Method not allowed' }), {
      status: 405,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  try {
    const body = (await req.json()) as {
      name?: string;
      email?: string;
      topic?: string;
      message?: string;
    };

    const name = String(body.name || '').trim();
    const email = String(body.email || '').trim();
    const topic = String(body.topic || 'General Question').trim();
    const message = String(body.message || '').trim();

    if (!name || !email || !message) {
      return new Response(
        JSON.stringify({ success: false, message: 'All fields are required.' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const recipient =
      (globalThis as unknown as { process?: { env?: Record<string, string | undefined> } })
        .process?.env?.CONTACT_EMAIL || DEFAULT_RECIPIENT;

    const formData = new FormData();
    formData.append('name', name);
    formData.append('email', email);
    formData.append('topic', topic);
    formData.append('message', message);
    formData.append('_subject', `[PixWeave] ${topic} from ${name}`);
    formData.append('_replyto', email);
    formData.append('_template', 'table');
    formData.append('_captcha', 'false');

    const upstream = await fetch(`https://formsubmit.co/ajax/${encodeURIComponent(recipient)}`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        Origin: 'https://pix-weave.vercel.app',
        Referer: 'https://pix-weave.vercel.app/contact',
      },
      body: formData,
    });

    const data = await upstream.json().catch(() => null);
    if (!upstream.ok || data?.success === 'false') {
      return new Response(
        JSON.stringify({
          success: false,
          message:
            data?.message || 'Mail service could not deliver the message. Please try again.',
        }),
        { status: 502, headers: { 'Content-Type': 'application/json' } }
      );
    }

    return new Response(
      JSON.stringify({ success: true, message: 'Message sent successfully.' }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  } catch {
    return new Response(
      JSON.stringify({
        success: false,
        message: 'Server error while sending your message. Please try again.',
      }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }
}
