export interface CardProps {
  /** Plain node, or a render-prop `({ hover }) => ReactNode` — use the
   * render-prop form when the card needs CardActions to hover-reveal. */
  children: React.ReactNode | ((state: { hover: boolean }) => React.ReactNode);
  /** If provided, the card renders as a button and lifts/shadows on hover. */
  onClick?: () => void;
  style?: React.CSSProperties;
  contentStyle?: React.CSSProperties;
}
/**
 * Card — the VitalHIS/shadcn-idiom entity-card container. DS default for any
 * grid of clickable record summaries (staff, services, rate plans, client
 * segments, roles, discounts, …). Owns hover elevation; pass a render-prop
 * child to read `hover` for a sibling CardActions.
 */
export declare function Card(props: CardProps): JSX.Element;

export interface CardSlotProps { children?: React.ReactNode; style?: React.CSSProperties; }
export declare function CardHeader(props: CardSlotProps): JSX.Element;
export declare function CardTitle(props: CardSlotProps): JSX.Element;
export declare function CardDescription(props: CardSlotProps): JSX.Element;
export declare function CardContent(props: CardSlotProps): JSX.Element;
export declare function CardFooter(props: CardSlotProps): JSX.Element;

export interface CardActionsProps {
  /** Hover state from the parent <Card>'s render-prop children. */
  hover: boolean;
  onEdit?: () => void;
  onDelete?: () => void;
  editLabel?: string;
  deleteLabel?: string;
  style?: React.CSSProperties;
}
/**
 * CardActions — the DS-standard hover-reveal Edit/Delete icon-button pair.
 * Place it in a CardHeader next to any status badge. Renders nothing unless
 * `hover` is true and at least one of onEdit/onDelete is passed. Every
 * entity-card grid in the product (Staff, Services, Discounts, Rate cards,
 * Client segments, Roles) uses this — add it to any new card grid too.
 */
export declare function CardActions(props: CardActionsProps): JSX.Element;
