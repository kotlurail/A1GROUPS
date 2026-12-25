import { useIsFocused } from '@react-navigation/native';
import { Modal, Platform, type ModalProps } from 'react-native';
import SaveBanner from './SaveBanner';

// Web dialogs render outside the tab scene, so a hidden tab can still block the active page.
export default function TabModal({ children, ...props }: ModalProps) {
  const focused = useIsFocused();
  if (Platform.OS === 'web' && !focused) return null;
  return <Modal {...props}>{children}<SaveBanner /></Modal>;
}
