import type { Bindings } from '../src/server/core';

export function localGmail(
  sender?: string,
  password?: string,
): { verify: () => Promise<true>; send: NonNullable<Bindings['GMAIL_SEND']> } | undefined;
