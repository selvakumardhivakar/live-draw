export function Icon({ name, className = 'ic', useId, ...rest }) {
  return (
    <svg className={className} {...rest}>
      <use id={useId} href={`#i-${name}`} />
    </svg>
  );
}
