import { useIsFocused } from '@react-navigation/native';
import { Modal, Platform, type ModalProps } from 'react-native';

// Web dialogs render outside the tab scene, so a hidden tab can still block the active page.
function WebTabModal(props: ModalProps) {
  const focused = useIsFocused();
  return focused ? <Modal {...props} /> : null;
}

export default Platform.OS === 'web' ? WebTabModal : Modal;
