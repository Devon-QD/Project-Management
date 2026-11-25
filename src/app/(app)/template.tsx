/**
 * Soft enter on segment change — keeps shell mounted while content eases in.
 * Uses existing tw-animate utilities; does not touch globals.css.
 */
export default function AppTemplate({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="animate-in fade-in-0 duration-150 motion-safe:animate-in">
      {children}
    </div>
  );
}
