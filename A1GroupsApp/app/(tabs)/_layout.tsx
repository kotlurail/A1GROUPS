import { BottomTabBar, type BottomTabBarProps } from '@react-navigation/bottom-tabs';
import { Tabs, router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Keyboard, Platform, ScrollView, Text, TouchableOpacity, View, useWindowDimensions } from 'react-native';
import { useColorScheme } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

const TABS = [
  { name: 'index',         title: 'Rentals',   icon: '\uf1b0' /* package */ },
  { name: 'decor',         title: 'Decors',    icon: '\uf18b' /* layers */ },
  { name: 'decorEstimate', title: 'Estimates', icon: '\uf16c' /* file-text */ },
  { name: 'employees',     title: 'Staff',     icon: '\uf20a' /* users */ },
  { name: 'accounts',      title: 'Accounts',  icon: '\uf151' /* credit-card */ },
  { name: 'bookings',      title: 'Bookings',  icon: '\uf127' /* calendar */ },
  { name: 'settings',      title: 'Settings',  icon: '\uf1d3' /* settings */ },
];

function TabIcon({ icon, focused, color }: { icon: string; focused: boolean; color: string }) {
  return (
    <View style={{
      alignItems: 'center', justifyContent: 'center',
      width: 44, height: 28, borderRadius: 11,
      backgroundColor: focused ? 'rgba(49,199,172,0.22)' : 'transparent',
    }}>
      <Text style={{ fontFamily: 'Feather', fontSize: 19, color }}>{icon}</Text>
    </View>
  );
}

function ExpenseButton() {
  return (
    <TouchableOpacity
      accessibilityRole="button"
      accessibilityLabel="Add Expense"
      onPress={() => router.navigate({ pathname: '/(tabs)/accounts', params: { action: 'addExpense' } })}
      style={{ flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center',
        paddingHorizontal: 18, minHeight: 44, borderRadius: 14, backgroundColor: '#08756F' }}>
      <Text style={{ color: 'white', fontSize: 20 }}>+</Text>
      <Text style={{ color: 'white', fontFamily: 'ManropeBold', fontSize: 14 }}>Add Expense</Text>
    </TouchableOpacity>
  );
}

function Sidebar({ state, navigation, expanded }: BottomTabBarProps & { expanded: boolean }) {
  const insets = useSafeAreaInsets();
  return (
    <ScrollView style={{ flexGrow: 0, width: (expanded ? 224 : 104) + insets.left, backgroundColor: '#0D2235' }}
      contentContainerStyle={{ paddingLeft: insets.left + 10, paddingRight: 10, paddingTop: insets.top + 24,
        paddingBottom: insets.bottom + 16, gap: 6 }} showsVerticalScrollIndicator={false}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: expanded ? 'flex-start' : 'center',
        paddingHorizontal: 10, gap: 12, marginBottom: 22 }}>
        <Text style={{ color: '#092B32', backgroundColor: '#73E2CC', fontFamily: 'ManropeExtraBold',
          fontSize: 19, paddingHorizontal: 9, paddingVertical: 7, borderRadius: 12, overflow: 'hidden' }}>A1</Text>
        {expanded && <Text style={{ fontFamily: 'ManropeExtraBold', color: 'white', fontSize: 19 }}>A1 Groups</Text>}
      </View>
      {state.routes.map((route, index) => {
        const tab = TABS.find(item => item.name === route.name);
        if (!tab) return null;
        const active = index === state.index;
        const color = active ? '#87F1DA' : '#C2D2DE';
        return (
          <TouchableOpacity key={route.key} accessibilityRole="tab" accessibilityLabel={tab.title} accessibilityState={{ selected: active }}
            onPress={() => {
              const event = navigation.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
              if (!active && !event.defaultPrevented) navigation.navigate(route.name);
            }}
            style={{ flexDirection: expanded ? 'row' : 'column', alignItems: 'center',
              justifyContent: expanded ? 'flex-start' : 'center', paddingHorizontal: expanded ? 16 : 2,
              minHeight: expanded ? 50 : 64, gap: expanded ? 14 : 5, borderRadius: 12,
              backgroundColor: active ? '#16444B' : 'transparent' }}>
            <Text style={{ fontFamily: 'Feather', color, fontSize: 20 }}>{tab.icon}</Text>
            <Text style={{ fontFamily: active ? 'ManropeBold' : 'ManropeSemiBold', color, fontSize: expanded ? 14 : 11 }}>{tab.title}</Text>
          </TouchableOpacity>
        );
      })}
    </ScrollView>
  );
}

export default function TabLayout() {
  const { width } = useWindowDimensions();
  const wide = width >= 760;
  const [typing, setTyping] = useState(false);
  useEffect(() => {
    if (Platform.OS === 'web') return;
    const show = Keyboard.addListener('keyboardDidShow', () => setTyping(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setTyping(false));
    return () => { show.remove(); hide.remove(); };
  }, []);
  const expanded = width >= 1100;
  const isDark = useColorScheme() === 'dark';
  const insets = useSafeAreaInsets();
  const surface = isDark ? '#14283B' : '#FFFFFF';
  const background = isDark ? '#0B1929' : '#F1F5F7';
  const gutter = wide ? Math.max(0, (width - (expanded ? 224 : 104) - insets.left - insets.right - 1180) / 2) : 0;

  return (
    <View style={{ flex: 1, backgroundColor: background }}>
    <Tabs
      backBehavior={Platform.OS === 'web' ? 'fullHistory' : 'history'}
      tabBar={props => wide ? <Sidebar {...props} expanded={expanded} /> : typing ? null : (
        <View style={{ backgroundColor: surface }}>
          <View style={{ alignSelf: 'flex-end', marginRight: 14 + insets.right, marginVertical: 5 }}>
            <ExpenseButton />
          </View>
          <BottomTabBar {...props} />
        </View>
      )}
      screenOptions={{
        headerShown: false,
        tabBarPosition: wide ? 'left' : 'bottom',
        sceneStyle: { backgroundColor: background, paddingLeft: gutter, paddingRight: gutter + (wide ? insets.right : 0),
          paddingBottom: wide && !typing ? 66 + insets.bottom : 0 },
        tabBarLabelPosition: 'below-icon',
        tabBarItemStyle: { paddingHorizontal: 0 },
        tabBarStyle: {
          backgroundColor: surface, borderTopWidth: 1, borderTopColor: isDark ? '#29445A' : '#DDE6EC',
          height: 66 + insets.bottom, paddingBottom: 6 + insets.bottom, paddingTop: 5,
          elevation: 0, shadowOpacity: 0,
        },
        tabBarActiveTintColor: isDark ? '#62E4CD' : '#08756F',
        tabBarInactiveTintColor: isDark ? '#A7BDCE' : '#607487',
      }}
    >
      {TABS.map(tab => (
        <Tabs.Screen
          key={tab.name}
          name={tab.name}
          options={{
            title: tab.title,
            tabBarAccessibilityLabel: tab.title,
            tabBarLabel: ({ color }) => (
              <Text numberOfLines={1} adjustsFontSizeToFit style={{
                flexShrink: 0, minWidth: Math.floor((width - insets.left - insets.right) / TABS.length) - 1,
                textAlign: 'center', fontFamily: 'ManropeBold', color,
                fontSize: width < 370 ? 8 : width < 420 ? 9 : 10, lineHeight: 16, letterSpacing: -0.3,
              }}>{tab.title}</Text>
            ),
            tabBarIcon: ({ focused, color }) => <TabIcon color={color} icon={tab.icon} focused={focused} />,
          }}
        />
      ))}
    </Tabs>
    {wide && !typing && (
      <View style={{ position: 'absolute', bottom: insets.bottom + 11, right: gutter + insets.right + 18 }}>
        <ExpenseButton />
      </View>
    )}
    </View>
  );
}
