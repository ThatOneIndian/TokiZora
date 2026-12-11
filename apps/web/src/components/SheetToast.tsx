import React, { createContext, useContext } from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';
import { planSheetLayout } from '../utils/sheetLayout';
import { UndoToast, type UndoToastProps } from './UndoToast';

/** Current toast + handlers, provided by App so open sheets can show it above themselves. */
export const SheetToastContext = createContext<UndoToastProps | null>(null);

/**
 * Renders the active toast inside a modal layer. Modals portal above the page-level toast
 * dock, so without this the undo toast sits underneath an open side sheet. On desktop the
 * toast is centred in the visible area left of the sheet; full-screen sheets get it at the
 * bottom edge, above the sheet.
 */
export function SheetToastDock({
  sheetWidthPx,
}: {
  sheetWidthPx: number;
}): React.ReactElement | null {
  const toast = useContext(SheetToastContext);
  const { width } = useWindowDimensions();
  if (!toast) {
    return null;
  }
  const layout = planSheetLayout(width);
  const rightInset = layout.fullScreen ? 0 : Math.min(sheetWidthPx, width);
  return (
    <View
      pointerEvents="box-none"
      testID="sheet-toast-dock"
      style={[styles.dock, { right: rightInset }]}
    >
      <UndoToast {...toast} />
    </View>
  );
}

const styles = StyleSheet.create({
  dock: {
    position: 'absolute',
    left: 0,
    bottom: 18,
    alignItems: 'center',
    paddingHorizontal: 16,
    zIndex: 100,
  },
});
