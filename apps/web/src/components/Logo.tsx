import { Link } from 'react-router';

export function Logo() {
  return (
    <Link
      to="/"
      className="inline-flex items-center gap-2 text-xl font-black text-brand-700"
      dir="ltr"
    >
      <img src="/favicon.svg" alt="" className="size-9" />
      <span>Kids Connect</span>
    </Link>
  );
}
