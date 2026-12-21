import React, { useState, useEffect, useRef } from 'react';
import {
  View, ScrollView, Text, TouchableOpacity, StyleSheet, ActivityIndicator,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { authApi } from '../lib/api';
import { saveToken } from '../lib/auth';

const PIN_LENGTH = 4;
const KEYS = ['1','2','3','4','5','6','7','8','9','','0','⌫'];

interface Props { onSuccess: () => void; }

export default function LoginScreen({ onSuccess }: Props) {
  const [pin, setPin]           = useState('');
  const [loading, setLoading]   = useState(false);
  const [error, setError]       = useState('');
  const [status, setStatus]     = useState('');
  const [seconds, setSeconds]   = useState(0);
  const [serverReady, setServerReady] = useState(false);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Wake up the server as soon as login screen appears
  useEffect(() => {
    authApi.ping()
      .then(() => setServerReady(true))
      .catch(() => setServerReady(false));
  }, []);
  const pinRef   = useRef('');

  useEffect(() => {
    return () => { if (timerRef.current) clearInterval(timerRef.current); };
  }, []);

  function startCountup() {
    setSeconds(0);
    timerRef.current = setInterval(() => {
      setSeconds(s => s + 1);
    }, 1000);
  }

  function stopCountup() {
    if (timerRef.current) { clearInterval(timerRef.current); timerRef.current = null; }
    setSeconds(0);
  }

  async function attemptLogin(pinValue: string) {
    setLoading(true);
    setError('');
    setStatus('Connecting to server…');
    startCountup();

    try {
      const { token } = await authApi.login(pinValue);
      stopCountup();
      await saveToken(token);
      onSuccess();
    } catch (e: any) {
      stopCountup();
      if (e?.message === 'TIMEOUT') {
        setError('Server timed out. Please try again.');
      } else if (e?.message === 'Incorrect PIN') {
        setError('Incorrect PIN. Please try again.');
      } else {
        setError('Could not connect. Check your internet.');
      }
      setPin('');
    } finally {
      setLoading(false);
      setStatus('');
    }
  }

  const handleKey = async (key: string) => {
    if (loading) return;

    if (key === '⌫') {
      setPin(p => p.slice(0, -1));
      setError('');
      return;
    }

    const next = pin + key;
    setPin(next);
    setError('');
    pinRef.current = next;

    if (next.length === PIN_LENGTH) {
      await attemptLogin(next);
    }
  };

  const statusText = loading
    ? seconds > 5
      ? `Server is starting up… (${seconds}s)`
      : status
    : serverReady
      ? 'Enter your PIN to continue'
      : 'Connecting to server…';

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
      <View style={styles.inner}>
        {/* Header */}
        <Text style={styles.logo}>A1</Text>
        <Text style={styles.title}>A1 Groups</Text>
        <Text style={styles.subtitle}>{statusText}</Text>

        {/* PIN dots / loading indicator */}
        {loading ? (
          <View style={styles.spinnerBox}>
            <ActivityIndicator color="#62E4CD" size="large" />
          </View>
        ) : (
          <View style={styles.dotsRow}>
            {Array.from({ length: PIN_LENGTH }).map((_, i) => (
              <View key={i} style={[styles.dot, i < pin.length && styles.dotFilled]} />
            ))}
          </View>
        )}

        {/* Error */}
        {error ? (
          <Text style={styles.error}>{error}</Text>
        ) : (
          <Text style={styles.errorPlaceholder} />
        )}

        {/* Keypad */}
        <View style={[styles.keypad, loading && styles.keypadDisabled]}>
          {KEYS.map((k, i) =>
            k === '' ? (
              <View key={i} style={styles.keyEmpty} />
            ) : (
              <TouchableOpacity
                key={i}
                style={[styles.key, k === '⌫' && styles.keyDelete, loading && styles.keyDisabled]}
                onPress={() => handleKey(k)}
                disabled={loading}
                activeOpacity={0.7}
              >
                <Text style={[styles.keyText, k === '⌫' && styles.keyDeleteText]}>{k}</Text>
              </TouchableOpacity>
            )
          )}
        </View>
      </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0B1929',
  },
  content: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: 12 },
  inner: {
    width: '100%', maxWidth: 420, paddingVertical: 26, borderRadius: 30,
    backgroundColor: '#102338', borderWidth: 1, borderColor: '#233D51',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
  },
  logo: {
    fontSize: 38,
    backgroundColor: '#113B45',
    borderColor: '#22605F',
    borderWidth: 1,
    borderRadius: 22,
    paddingHorizontal: 16,
    paddingVertical: 5,
    marginBottom: 8,
    fontFamily: 'ManropeExtraBold',
    color: '#62E4CD',
    letterSpacing: -2,
  },
  title: {
    fontSize: 24,
    fontFamily: 'ManropeBold',
    color: '#ffffff',
    marginTop: 4,
    marginBottom: 6,
  },
  subtitle: {
    fontFamily: 'Manrope', fontSize: 14,
    color: '#ADC3D4',
    marginBottom: 24,
    textAlign: 'center',
  },
  spinnerBox: {
    height: 58,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 12,
  },
  dotsRow: {
    flexDirection: 'row',
    gap: 16,
    marginBottom: 12,
  },
  dot: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 2,
    borderColor: '#62E4CD',
    backgroundColor: 'transparent',
  },
  dotFilled: {
    backgroundColor: '#62E4CD',
  },
  error: {
    color: '#FF969D',
    fontFamily: 'Manrope', fontSize: 13,
    marginBottom: 20,
    height: 18,
    textAlign: 'center',
  },
  errorPlaceholder: {
    height: 18,
    marginBottom: 20,
  },
  keypad: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    width: 270,
    gap: 16,
    justifyContent: 'center',
  },
  keypadDisabled: {
    opacity: 0.35,
  },
  key: {
    width: 76,
    height: 76,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#29445A',
    backgroundColor: '#19354C',
    alignItems: 'center',
    justifyContent: 'center',
  },
  keyEmpty: {
    width: 76,
    height: 76,
  },
  keyDelete: {
    backgroundColor: '#263445',
  },
  keyDisabled: {
    opacity: 0.5,
  },
  keyText: {
    fontSize: 26,
    fontFamily: 'ManropeSemiBold',
    color: '#ffffff',
  },
  keyDeleteText: {
    fontSize: 22,
    color: '#FFACAF',
  },
});
