import { conceptPath, useBasePath } from './navigation';

/** A real link to the concept's canonical URL that navigates in the app on a plain click. */
export function ConceptLink({ uuid, onOpen, className, children, ...rest }) {
  const basePath = useBasePath();
  return (
    <a
      href={conceptPath(basePath, uuid)}
      className={className}
      onClick={(event) => {
        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        onOpen(uuid);
      }}
      {...rest}
    >
      {children}
    </a>
  );
}
