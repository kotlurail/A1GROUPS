import React, { useSyncExternalStore } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { dismiss, snapshot, subscribe } from './saveStatus';

export default function SaveBanner() {
  const notices = useSyncExternalStore(subscribe, snapshot, snapshot);
  const { top } = useSafeAreaInsets();
  if (!notices.length) return null;
  const pending = notices.filter(n => n.state === 'pending');
  const errors = notices.filter(n => n.state === 'error');
  const current = pending[0] ?? notices[notices.length - 1];
  const visible = [errors[0], current.state !== 'error' ? current : undefined];
  return (
    <View pointerEvents="box-none" style={[styles.host, { top: top + 8 }]}>
      {visible.map(n => {
        if (!n) return null;
        const busy = n.state === 'pending';
        const count = busy ? pending.length : n.state === 'error' ? errors.length : 1;
        return (
          <View key={n.id} pointerEvents={busy ? 'none' : 'box-none'}
            style={[styles.banner, styles[n.state]]}>
            {busy && <ActivityIndicator color="#fff" size="small" />}
            <Text accessibilityLiveRegion="polite" style={styles.message}>
              {n.text}{count > 1 ? ' (+' + (count - 1) + ' more)' : ''}
            </Text>
            {!busy && <Pressable accessibilityRole="button" accessibilityLabel="Dismiss notification"
              onPress={() => dismiss(n.id)} style={styles.close}>
              <Text style={styles.icon}>×</Text>
            </Pressable>}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  host: { position: 'absolute', left: 12, right: 12, alignItems: 'center', zIndex: 10000, gap: 6 },
  banner: { width: '100%', maxWidth: 460, borderRadius: 14, flexDirection: 'row',
    alignItems: 'center', paddingLeft: 16, gap: 10, elevation: 6 },
  pending: { backgroundColor: '#173650', paddingRight: 16 },
  success: { backgroundColor: '#076D60' },
  error: { backgroundColor: '#9B3428' },
  message: { flex: 1, color: '#fff', fontFamily: 'ManropeBold', fontSize: 14, paddingVertical: 13 },
  close: { width: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  icon: { color: '#fff', fontSize: 23 },
});
