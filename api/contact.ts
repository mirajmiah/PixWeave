import type { IncomingMessage, ServerResponse } from 'http';

interface VercelRequest extends IncomingMessage {
  body?: {
    name?: string;
    email?: string;
    topic?: string;
    message?: string;
  };
}

interface VercelResponse extends ServerResponse {
  status: (code: number) => VercelResponse;
  json: (data: unknown) => void;
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  if (req.method !== 'POST') {
    res.status(405).json({ success: false, message: 'Method not allowed.' });
    return;
  }

  try {
    let body = req.body;
    if (!body || typeof body === 'string') {
      const raw = await new Promise<string>((resolve) => {
        if (typeof body === 'string') return resolve(body);
        let data = '';
        req.on('data', (chunk) => {
          data += chunk;
        });
        req.on('end', () => resolve(data));
      });
      body = raw ? JSON.parse(raw) : {};
    }

    const name = String(body?.name || '').trim();
    const email = String(body?.email || '').trim();
    const topic = String(body?.topic || 'General Question').trim();
    const message = String(body?.message || '').trim();

    if (!name || !email || !message) {
      res.status(400).json({ success: false, message: 'Please fill in all fields.' });
      return;
    }

    const accessKey = process.env.WEB3FORMS_ACCESS_KEY;
    if (!accessKey) {
      res.status(503).json({
        success: false,
        message:
          'Contact service is not configured yet. Please add WEB3FORMS_ACCESS_KEY in Vercel Environment Variables and redeploy.',
      });
      return;
    }

    const upstream = await fetch('https://api.web3forms.com/submit', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        access_key: accessKey,
        subject: `[PixWeave] ${topic} from ${name}`,
        from_name: name,
        replyto: email,
        email,
        topic,
        message,
      }),
    });

    const data = (await upstream.json().catch(() => null)) as
      | { success?: boolean; message?: string }
      | null;

    if (!upstream.ok || !data?.success) {
      res.status(502).json({
        success: false,
        message: data?.message || 'Mail service could not deliver the message. Please try again.',
      });
      return;
    }

    res.status(200).json({ success: true, message: 'Message sent successfully!' });
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'Unexpected server error.';
    res.status(500).json({
      success: false,
      message: `Server error: ${detail}`,
    });
  }
}
