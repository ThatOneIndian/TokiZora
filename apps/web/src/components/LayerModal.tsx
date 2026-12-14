import React, { createContext, useContext, useEffect, useState } from 'react';
import { Modal, Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import type { ModalLayer } from '../hooks/useModalLayer';

const Opening = createContext(false);

/** A dialog over whatever is open; its content is one `Backdrop` with the card in it. */
export function LayerModal({
  visible = true,
  layer,
  onClose,
  children,
}: {
  visible?: boolean;
  layer: ModalLayer;
  onClose: () => void;
  children: React.ReactNode;
}): React.ReactElement {
  const [opening, setOpening] = useState(true);
  useEffect(() => {
    if (!visible) {
      setOpening(true);
    }
  }, [visible]);
  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onShow={() => setOpening(false)}
      onRequestClose={layer.guardClose(onClose)}
    >
      <Opening.Provider value={opening}>{children}</Opening.Provider>
    </Modal>
  );
}

/**
 * The dimmed ground of a dialog, which closes it when pressed. It comes after the card for the keyboard: a focus trap
 * takes the first thing it finds, and that has to be in the card. `data-opening` marks the dialog until it has faded
 * in; see `keepFocusInOpeningLayer`.
 */
export function Backdrop({
  label,
  onClose,
  style,
  children,
}: {
  /** Leave out when the card fills the screen. */
  label?: string;
  onClose: () => void;
  style: StyleProp<ViewStyle>;
  children: React.ReactNode;
}): React.ReactElement {
  const opening = useContext(Opening);
  return (
    <View style={style} {...(opening ? ({ dataSet: { opening: 'true' } } as object) : {})}>
      {children}
      {label ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={label}
          onPress={onClose}
          style={[StyleSheet.absoluteFill, styles.behind]}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  behind: { zIndex: -1 },
});
