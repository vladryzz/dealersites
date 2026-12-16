/** A text in which the phone number never breaks across lines. */
export function KeepPhoneWhole({ text, phone }: { text: string; phone: string }) {
  const [start, ...rest] = text.split(phone);
  return (
    <>
      {start}
      {rest.map((part, index) => (
        <span key={index}>
          <span className="whitespace-nowrap tabular-nums">{phone}</span>
          {part}
        </span>
      ))}
    </>
  );
}
