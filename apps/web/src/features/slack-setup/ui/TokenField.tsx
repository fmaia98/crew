import { useState } from "react";

export function TokenField({
  label,
  placeholder,
  busy,
  button,
  onSubmit,
}: {
  label: string;
  placeholder: string;
  busy: boolean;
  button: string;
  onSubmit(token: string): void;
}) {
  const [token, setToken] = useState("");
  const id = `slack-${label.replace(/\W+/g, "-").toLowerCase()}`;
  return (
    <form
      className="slack-token"
      onSubmit={(e) => {
        e.preventDefault();
        if (token.trim()) onSubmit(token.trim());
      }}
    >
      <label htmlFor={id}>{label}</label>
      <div className="login-code">
        <input
          id={id}
          type="password"
          autoComplete="off"
          spellCheck={false}
          value={token}
          placeholder={placeholder}
          onChange={(e) => setToken(e.target.value)}
        />
        <button className="btn-primary" type="submit" disabled={busy || !token.trim()}>
          {busy ? "Working…" : button}
        </button>
      </div>
    </form>
  );
}
