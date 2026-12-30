import type { IncomingMessage, ServerResponse } from 'http';
import nodemailer from 'nodemailer';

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

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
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

    const gmailUser = process.env.GMAIL_USER;
    const gmailPass = process.env.GMAIL_APP_PASSWORD;

    if (!gmailUser || !gmailPass) {
      res.status(503).json({
        success: false,
        message:
          'Gmail SMTP is not configured yet. Please add GMAIL_USER and GMAIL_APP_PASSWORD in Vercel Environment Variables and redeploy.',
      });
      return;
    }

    const transporter = nodemailer.createTransport({
      service: 'gmail',
      auth: {
        user: gmailUser,
        pass: gmailPass.replace(/\s+/g, ''),
      },
    });

    await transporter.sendMail({
      from: `"PixWeave Contact" <${gmailUser}>`,
      to: gmailUser,
      replyTo: `"${name}" <${email}>`,
      subject: `[PixWeave] ${topic} from ${name}`,
      text: `Name: ${name}\nEmail: ${email}\nTopic: ${topic}\n\nMessage:\n${message}`,
      html: `
        <div style="font-family: Arial, sans-serif; line-height: 1.5; color: #0f172a;">
          <h2 style="margin: 0 0 12px; color: #4f46e5;">New PixWeave Contact Message</h2>
          <p style="margin: 4px 0;"><strong>Name:</strong> ${escapeHtml(name)}</p>
          <p style="margin: 4px 0;"><strong>Email:</strong> ${escapeHtml(email)}</p>
          <p style="margin: 4px 0;"><strong>Topic:</strong> ${escapeHtml(topic)}</p>
          <hr style="margin: 16px 0; border: none; border-top: 1px solid #e2e8f0;" />
          <p style="white-space: pre-wrap; margin: 0;">${escapeHtml(message)}</p>
        </div>
      `,
    });

    res.status(200).json({ success: true, message: 'Message sent successfully!' });
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'Unexpected server error.';
    res.status(500).json({
      success: false,
      message: `Could not send email: ${detail}`,
    });
  }
}
