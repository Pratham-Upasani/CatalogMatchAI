import { createTransport } from 'nodemailer';

export function localGmail(sender, password) {
  const user = sender?.trim();
  const pass = password?.replace(/\s/g, '');
  if (!user || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(user) || !pass || !/^[a-z0-9]{16}$/i.test(pass))
    return undefined;

  const transport = createTransport({
    host: 'smtp.gmail.com',
    port: 465,
    secure: true,
    auth: { user, pass },
    connectionTimeout: 8000,
    greetingTimeout: 8000,
    socketTimeout: 12_000,
    disableFileAccess: true,
    disableUrlAccess: true,
  });
  return {
    verify: () => transport.verify(),
    async send(message) {
      const result = await transport.sendMail({ ...message, from: { name: 'CatalogMatchAI', address: user } });
      if (!result.accepted.length) throw new Error('Gmail did not accept the recipient.');
    },
  };
}
