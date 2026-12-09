export function Mascot({
  className,
  small = false,
}: {
  className?: string;
  small?: boolean;
}) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 128 128"
      className={className}
      fill="none"
    >
      <path
        d="M32 91l-4 21-13 6m69-22 5 17 16 2"
        stroke="currentColor"
        strokeWidth="7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="m19 44 28-25 56 7 10 50-31 25-57-11z"
        fill="var(--ice)"
        stroke="currentColor"
        strokeWidth="3.5"
        strokeLinejoin="round"
      />
      <path
        d="m19 44 57 10 27-28-56-7z"
        fill="var(--surface)"
        stroke="currentColor"
        strokeWidth="3.5"
        strokeLinejoin="round"
      />
      <path
        d="m76 54 6 47 31-25-10-50z"
        fill="var(--ice-edge)"
        stroke="currentColor"
        strokeWidth="3.5"
        strokeLinejoin="round"
      />
      {!small && (
        <>
          <path
            d="m31 49 7 1m6 2 7 1m42 2 5-6m-6 15 5-5"
            stroke="var(--surface)"
            strokeWidth="2.5"
            strokeLinecap="round"
          />
          <path
            d="m17 64-6 11 9 6m96-24 7 9-8 10"
            stroke="currentColor"
            strokeWidth="3.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="43" cy="68" r="3.2" fill="currentColor" />
          <circle cx="62" cy="71" r="3.2" fill="currentColor" />
        </>
      )}
    </svg>
  );
}
