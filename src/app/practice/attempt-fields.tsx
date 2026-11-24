import type { AttemptOrigin } from "./messages.ts";

/** The fields every answering form carries back to its action. */
export function AttemptFields({
  attempt,
  origin,
}: {
  attempt: string;
  origin: AttemptOrigin;
}) {
  return (
    <>
      <input type="hidden" name="attempt" value={attempt} />
      {origin === "today" ? (
        <input type="hidden" name="today" value="1" />
      ) : "set" in origin ? (
        <input type="hidden" name="set" value={origin.set} />
      ) : (
        <>
          <input type="hidden" name="code" value={origin.code} />
          {origin.again && <input type="hidden" name="again" value="1" />}
        </>
      )}
    </>
  );
}
