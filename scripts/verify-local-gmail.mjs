import { localGmail } from './local-gmail.mjs';

const gmail = localGmail(process.env.GMAIL_SENDER, process.env.GMAIL_APP_PASSWORD);
if (!gmail) {
  console.error('Add GMAIL_SENDER and a Google app password to the ignored .dev.vars file.');
  process.exitCode = 1;
} else {
  try {
    await gmail.verify();
    console.log('Gmail accepted the sender credentials over TLS.');
  } catch (error) {
    const code = error?.code;
    console.error(
      code === 'EAUTH'
        ? 'Gmail rejected these sender credentials. Check the address and app password.'
        : 'Could not verify the Gmail sender over SMTP. Check the network and try again.',
    );
    process.exitCode = 1;
  }
}
