import { Wordmark } from "../wordmark";

export default function DemoLayout({ children }) {
  return (
    <>
      <header className="top shell"><Wordmark /><a className="text-link" href="/">Conhecer o ZapSpot</a></header>
      <main className="shell flow-page">{children}</main>
    </>
  );
}
