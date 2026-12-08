// @afk4/ui/react — общие компоненты обеих админок поверх классов кита (kit.css, screen.css).
// Строк внутри нет: каждая подпись приходит пропсом, поэтому кит не зависит от @afk4/i18n и
// одинаково служит Панели и Platform Control.
export { Button, CloseButton, Spinner, IconButton, type ButtonProps, type ButtonSize, type ButtonVariant, type IconButtonProps } from './Button';
export { RowActions, type RowAction } from './RowActions';
export { Segmented, Tabs, type SegmentOption, type TabItem } from './Tabs';
export { CountChip, FilterChip, StatusBadge, type CountChipProps, type StatusTone } from './chips';
export { EmptyState, LoadFailure, type EmptyNext } from './states';
export { Money, Num } from './numbers';
export { SectionHeader, type HeaderCounts } from './SectionHeader';
export { Inspector, type Fact } from './Inspector';
export { useBlockedReason } from './BlockedReason';
export { Field, fieldErrorId } from './Field';
export { DateRange, type DateRangeValue } from './DateRange';
export { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './Table';
export { Dialog, useDialogFocus, useEscapeToClose } from './Dialog';
export { ToastProvider, useToast, type ToastAction, type ToastApi, type ToastLabels, type ToastOptions, type ToastTone } from './Toast';
export { DeferredSkeleton, SKELETON_DELAY_MS, SkeletonControl, SkeletonLine, SkeletonTabs, SkeletonTiles, skeletonLineWidth, useDeferredFlag } from './Skeleton';
export { Select, type SelectOption } from './Select';
export { Switch, type SwitchProps } from './Switch';
export { BRAND_COLORS, BRAND_COLOR_LABEL_KEYS } from './brandColors';
export { downloadBlob, downloadTextFile } from './download';
export { copyText } from './clipboard';
export { createSessionStore, type SessionStore, type StorageLike } from './sessionStore';
export { useDismiss } from './useDismiss';
export { useClock } from './useClock';
export { useLoadable, type Loadable, type LoadableOptions } from './useLoadable';
export { usePolling } from './usePolling';
export { handleRadioGroupKeys, radioTabIndex, rovingTarget } from './radioGroup';
