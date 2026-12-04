export interface StatusBadgeProps {
  /** Status key — drives color and default label */
  status: 'confirmed' | 'pending' | 'cancelled' | 'active' | 'completed'
        | 'draft' | 'overdue' | 'paid' | 'sent';
  /** Override the display label; defaults to capitalised status key */
  label?: string;
  /** Size variant — md (default) or sm */
  size?: 'sm' | 'md';
}

export declare function StatusBadge(props: StatusBadgeProps): JSX.Element;
