import Modal from './TabModal';
﻿import { useState, type ReactNode } from 'react';
import { Alert, Platform, Pressable, Text, TouchableOpacity, View, type StyleProp, type ViewStyle } from 'react-native';

type Props = {
  children: ReactNode;
  style: StyleProp<ViewStyle>;
  onPrint: (withPrices: boolean) => void;
};

export default function DecorPrintButton({ children, style, onPrint }: Props) {
  const [open, setOpen] = useState(false);
  const choices = [
    { text: 'Print without prices', onPress: () => onPrint(false) },
    { text: 'Print with prices', onPress: () => onPrint(true) },
  ];
  function choose() {
    if (Platform.OS === 'web') setOpen(true);
    else Alert.alert('Print decor event', 'Choose the details to include.', [
      ...choices, { text: 'Cancel', style: 'cancel' },
    ]);
  }
  return (
    <>
      <TouchableOpacity accessibilityRole="button" accessibilityLabel="Print decor event" style={style} onPress={choose}>
        {children}
      </TouchableOpacity>
      {open && (
        <Modal transparent visible onRequestClose={() => setOpen(false)}>
          <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', padding: 16 }}>
            <Pressable onPress={() => setOpen(false)} style={{ position: 'absolute', inset: 0, backgroundColor: 'rgba(11,25,41,0.55)' }} />
            <View style={{ width: '100%', maxWidth: 380, backgroundColor: 'white', borderRadius: 20, padding: 22, gap: 12 }}>
              <Text style={{ fontFamily: 'ManropeExtraBold', fontSize: 19, color: '#12283E' }}>Print decor event</Text>
              {choices.map(({ text, onPress }, index) => (
                <TouchableOpacity key={text} accessibilityRole="button" onPress={() => { setOpen(false); onPress(); }}
                  style={{ padding: 14, borderRadius: 12, backgroundColor: index ? '#E4F4F1' : '#08756F' }}>
                  <Text style={{ textAlign: 'center', fontFamily: 'ManropeBold', color: index ? '#075B56' : 'white' }}>{text}</Text>
                </TouchableOpacity>
              ))}
              <TouchableOpacity accessibilityRole="button" onPress={() => setOpen(false)} style={{ padding: 10 }}>
                <Text style={{ textAlign: 'center', fontFamily: 'ManropeSemiBold', color: '#566B7D' }}>Cancel</Text>
              </TouchableOpacity>
            </View>
          </View>
        </Modal>
      )}
    </>
  );
}
