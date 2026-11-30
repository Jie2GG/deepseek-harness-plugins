/**
 * The glyphs this package draws, vendored from the source plugin's shared icon
 * set so the plugin carries no workspace dependency.
 *
 * Every glyph is a plain React component drawing a root `<svg>` through
 * {@link IconBase}, which owns the contract all icons share (the namespace, the
 * square size, the decorative/accessible default). The artwork — fills, strokes
 * and stroke widths — sits on each glyph's children, and every color is
 * `currentColor`, so a glyph inherits the control around it and follows the
 * active light or dark appearance. A plugin bundle inlines only what it imports,
 * so nothing here is fetched at runtime.
 *
 * `IconTrashOutlineRegular` and `IconChevronDownOutlineRegular` are the names the
 * source imported through its shared UI layer (the shell-style glyphs used by the
 * select and session controls); they alias the same artwork and keep that one
 * import boundary.
 */
import type { ReactElement, ReactNode } from 'react'

/** What every icon in this package accepts. */
export interface IconProps {
  /** Square edge length in px. Defaults to 16, the box the artwork is drawn for. */
  size?: number
  className?: string
  /**
   * Accessible name. Without it the glyph is decorative and gets
   * `aria-hidden="true"`, which is the right default when the control around it
   * already carries the label.
   */
  title?: string
}

/** The shared root every icon renders. */
export interface IconBaseProps extends IconProps {
  /** The source artwork's viewBox, kept per icon rather than assumed to be 24. */
  viewBox: string
  children: ReactNode
}

/**
 * Draw an icon's root `<svg>`.
 *
 * @param props - the shared contract: size, class, optional accessible title, the
 *   per-icon viewBox, and the artwork children.
 * @returns the svg element, decorative unless a title names it.
 */
export function IconBase({
  size = 16,
  className,
  title,
  viewBox,
  children,
}: IconBaseProps): ReactElement {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox={viewBox}
      className={className}
      role={title === undefined ? undefined : 'img'}
      aria-hidden={title === undefined ? true : undefined}
      focusable="false"
    >
      {title === undefined ? null : <title>{title}</title>}
      {children}
    </svg>
  )
}

/** An archive box: store something out of the way. Drawn on the Settings nav entry. */
export function IconArchive(props: IconProps): ReactElement {
  return (
    <IconBase {...props} viewBox="0 0 24 24">
      <g fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2">
        <rect width="20" height="5" x="2" y="3" rx="1" />
        <path d="M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8m-10 4h4" />
      </g>
    </IconBase>
  )
}

/** A chevron pointing down. Drawn on the toolbar's filter triggers. */
export function IconChevronDown(props: IconProps): ReactElement {
  return (
    <IconBase {...props} viewBox="0 0 24 24">
      <path fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="m6 9l6 6l6-6" />
    </IconBase>
  )
}

/** A trash can: delete. Drawn on the session-menu delete row and its footer action. */
export function IconTrash(props: IconProps): ReactElement {
  return (
    <IconBase {...props} viewBox="0 0 24 24">
      <path fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M10 11v6m4-6v6m5-11v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
    </IconBase>
  )
}

/** Shell-style names for the glyphs the select and session controls draw. */
export { IconChevronDown as IconChevronDownOutlineRegular }
export { IconTrash as IconTrashOutlineRegular }
