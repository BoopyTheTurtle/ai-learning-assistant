import type { Flash } from "../flash.ts";

/** The problems a refused upload or edit left behind, as a list. */
export function Problems({ flash }: { flash: Flash | null }) {
  if (!flash || flash.problems.length === 0) return null;
  return (
    <>
      <ul>
        {flash.problems.map((problem, index) => (
          <li key={index}>{problem}</li>
        ))}
      </ul>
      {flash.more > 0 && (
        <p>
          … et {flash.more} autre{flash.more > 1 ? "s" : ""} problème
          {flash.more > 1 ? "s" : ""}.
        </p>
      )}
    </>
  );
}
