export type EmailMessage = {
  to: string;
  subject: string;
  text: string;
};

/** Sends email. Faked in tests; the transport is chosen at deployment. */
export type EmailSender = {
  send(message: EmailMessage): Promise<void>;
};

/** The source of the current time. Faked in tests. */
export type Clock = {
  now(): Date;
};
