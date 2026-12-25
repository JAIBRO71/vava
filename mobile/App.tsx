import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, Alert, Animated, AppState, Image, KeyboardAvoidingView, Modal, Platform, Pressable, RefreshControl, SafeAreaView, ScrollView, StyleSheet, Switch, Text, TextInput, View, useColorScheme } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { GlassView, isGlassEffectAPIAvailable, isLiquidGlassAvailable } from 'expo-glass-effect';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import Constants from 'expo-constants';
import { WebView } from 'react-native-webview';

type MenuItem = { id: string; name: string; description?: string; price: number; stock: number; category: string; kitchenId: number; image?: string };
type OrderItem = MenuItem & { quantity: number; status?: string };
type OrderTicket = { id: string; kitchenId: number; status: string; items: OrderItem[] };
type Order = { id: string; number: number; studentId: string; total: number; payment: string; paymentMethod?: string; paymentDetail?: string; paymentChannel?: string; transactionId?: string; status: string; createdAt?: string; paidAt?: string; closedAt?: string; note?: string; pickupAt?: string; estimatedMinutes?: number; estimatedReadyAt?: string; items: OrderItem[]; tickets?: OrderTicket[] };
type OnlinePayMethod = 'UPI' | 'Card' | 'NetBanking';
type PaymentConfig = { provider: 'stripe' | 'demo'; stripeEnabled: boolean; currency: string; testMode: boolean; webhookConfigured: boolean };
type StripeStartResult = { provider: 'stripe'; sessionId: string; url: string; orderId: string; testMode: boolean } | { alreadyPaid: true; order: Order };
type SpendingRange = 'today' | '7d' | '30d' | 'all' | 'custom';
type SpendingData = { studentId: string; from: string | null; to: string | null; orders: Order[]; summary: { totalSpent: number; pendingTotal: number; paidCount: number; pendingCount: number; itemCount: number } };
type DemoStudent = { id: string; name: string; department: string; year: number };
type StudentSession = { token: string; student: DemoStudent };
function asStudent(value: any): DemoStudent | null {
  if (!value || typeof value.id !== 'string' || !value.id || typeof value.name !== 'string' || !value.name) return null;
  return {
    id: value.id,
    name: value.name,
    department: typeof value.department === 'string' ? value.department : '',
    year: Number(value.year) || 1
  };
}
function localDay(date: Date) {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
}
function shiftDays(days: number) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return localDay(d);
}
function shortDate(value?: string) {
  if (!value) return '';
  const d = new Date(value.length === 10 ? value + 'T00:00:00' : value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleDateString([], { day: 'numeric', month: 'short' });
}
function clockTime(value?: string) {
  if (!value) return '';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}
type Tab = 'menu' | 'cart' | 'orders' | 'settings';
type StudentPrefs = { mode: 'system' | 'light' | 'dark'; reduceMotion: boolean };
const defaultStudentPrefs: StudentPrefs = { mode: 'system', reduceMotion: false };
const DEVICE_PREFS_KEY = 'campus-canteen.device-prefs.v1';
const LAST_STUDENT_KEY = 'campus-canteen.last-student.v1';
const FAVOURITES_KEY = 'campus-canteen.favourites.v1';
const ORDER_CHANNEL_ID = 'orders';
Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false })
});
async function ensureNotificationPermission() {
  try {
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync(ORDER_CHANNEL_ID, {
        name: 'Order updates',
        importance: Notifications.AndroidImportance.HIGH,
        sound: 'default',
        vibrationPattern: [0, 250, 250, 250]
      });
    }
    const current = await Notifications.getPermissionsAsync();
    if (current.granted || current.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL) return true;
    if (!current.canAskAgain) return false;
    const requested = await Notifications.requestPermissionsAsync();
    return requested.granted || requested.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL;
  } catch { return false; }
}
async function notifyItemsReady(order: Order, items: OrderItem[]) {
  try {
    if (!(await ensureNotificationPermission())) return;
    const names = items.map(i => i.quantity + ' × ' + i.name).join(', ');
    const allReady = order.status === 'Ready';
    const unpaid = order.payment !== 'Paid';
    const nextStep = unpaid ? 'Pay online in the app or at the billing counter, then show your pickup QR to staff.' : 'Show your pickup QR in Your orders to collect.';
    await Notifications.scheduleNotificationAsync({
      content: {
        title: allReady ? 'Order #' + order.number + ' is ready' : 'Order #' + order.number + ': items ready',
        body: (names ? names + ' — ' : '') + (allReady && unpaid ? 'Your order is ready. Pay online in the app or at the billing counter to collect it.' : nextStep),
        data: { orderId: order.id },
        sound: 'default'
      },
      trigger: Platform.OS === 'android' ? { channelId: ORDER_CHANNEL_ID } : null
    });
  } catch {}
}
function normalizePrefs(value: unknown): StudentPrefs {
  const raw = (value && typeof value === 'object' ? value : {}) as { mode?: unknown; reduceMotion?: unknown };
  return {
    mode: raw.mode === 'light' || raw.mode === 'dark' ? raw.mode : 'system',
    reduceMotion: Boolean(raw.reduceMotion)
  };
}
const expoHost = Constants.expoConfig?.hostUri?.split(':')[0];
const API = expoHost ? 'http://' + expoHost + ':3001' : (process.env.EXPO_PUBLIC_API_URL || (Platform.OS === 'android' ? 'http://10.0.2.2:3001' : 'http://localhost:3001'));
const categories = ['All', 'Breakfast', 'Meals', 'Snacks', 'Drinks'];
const onlineBanks = ['Campus Bank', 'State Bank of India', 'HDFC Bank', 'ICICI Bank', 'Axis Bank'];
const payMethods: [OnlinePayMethod, string][] = [['UPI', 'UPI'], ['Card', 'Card'], ['NetBanking', 'Net banking']];
const kitchenLabels: Record<number, string> = { 1: 'South Indian', 2: 'Chinese', 3: 'Snacks', 4: 'Beverages' };
const emoji: Record<string, string> = { Breakfast: '🥘', Meals: '🍜', Snacks: '🥪', Drinks: '☕' };
const rupees = (n: number) => '₹' + n.toLocaleString('en-IN', { maximumFractionDigits: 2 });
function readyEstimate(order: Order) {
  if (order.status === 'Closed') return 'Closed';
  if (order.status === 'Collected') return 'Collected';
  if (order.status === 'Ready') return 'Ready';
  if ((order.items || []).some(i => i.status === 'Prepared')) return 'Some items ready';
  if (order.estimatedReadyAt) {
    const date = new Date(order.estimatedReadyAt);
    return date.getTime() <= Date.now() ? 'Due soon' : 'Around ' + date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  return order.estimatedMinutes ? '~' + order.estimatedMinutes + ' min after ordering' : '';
}
function itemNames(order: Order, statuses: string[]) {
  return (order.items || []).filter(i => i.status && statuses.includes(i.status)).map(i => i.quantity + ' × ' + i.name).join(', ');
}
type OrderFilter = 'all' | 'pending' | 'preparing' | 'ready' | 'collected';
const orderFilters: [OrderFilter, string][] = [['all', 'All'], ['pending', 'Pending'], ['preparing', 'Preparing'], ['ready', 'Ready'], ['collected', 'Collected']];
function matchesOrderFilter(order: Order, filter: OrderFilter) {
  if (filter === 'all') return true;
  if (filter === 'pending') return order.payment !== 'Paid';
  return order.status.toLowerCase() === filter;
}
type ThemePack = { id: string; name: string; primary: string; accent: string };
type BrandSettings = { name: string; theme: string; logo: string; mode?: 'light' | 'dark'; studentMode?: 'light' | 'dark'; packs?: ThemePack[] };
const brandColors: Record<string, { forest: string; accent: string; bg: string }> = {
  forest: { forest: '#183c32', accent: '#d9f28a', bg: '#f5f6f1' },
  ocean: { forest: '#16466a', accent: '#a6e7f5', bg: '#f1f6fa' },
  plum: { forest: '#57345e', accent: '#efd1f7', bg: '#f7f2f8' },
  terracotta: { forest: '#743d2c', accent: '#ffd3a6', bg: '#faf4ef' },
  mono: { forest: '#242424', accent: '#e5e5e5', bg: '#f5f5f5' },
  spring: { forest: '#41633c', accent: '#f6c5db', bg: '#f4f8ef' },
  summer: { forest: '#146477', accent: '#ffe18a', bg: '#eff9fa' },
  autumn: { forest: '#804323', accent: '#f8bc70', bg: '#fbf4eb' },
  winter: { forest: '#344b75', accent: '#c9e7ff', bg: '#f1f5fb' },
};
const defaultBrand: BrandSettings = { name: 'Campus Canteen', theme: 'forest', logo: '' };
const BrandContext = React.createContext<{ brand: BrandSettings; prefs: StudentPrefs }>({ brand: defaultBrand, prefs: defaultStudentPrefs });
function useBrand() {
  const { brand, prefs } = React.useContext(BrandContext);
  const systemScheme: 'light' | 'dark' = useColorScheme() === 'dark' ? 'dark' : 'light';
  const mode = prefs.mode === 'system' ? systemScheme : prefs.mode;
  const pack = brand.packs?.find(p => p.id === brand.theme);
  const palette = pack ? { forest: pack.primary, accent: pack.accent, bg: '#f5f6f1' } : brandColors[brand.theme] || brandColors.forest;
  const colors = { ...palette, bg: mode === 'dark' ? '#16181c' : palette.bg };
  const styles = React.useMemo(() => makeBrandStyles(colors, mode === 'dark'), [colors.forest, colors.accent, colors.bg, mode]);
  return { ...brand, systemScheme, mode, prefs, colors, styles };
}
class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}
async function api<T>(route: string, method = 'GET', data?: unknown, token?: string): Promise<T> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = 'Bearer ' + token;
  let response;
  try {
    response = await fetch(API + '/api/' + route, {
      method, headers, ...(data ? { body: JSON.stringify(data) } : {})
    });
  } catch {
    throw new ApiError('Cannot reach the canteen server. Check the connection and try again.', 0);
  }
  let result: any = null;
  try { result = await response.json(); } catch {}
  if (!response.ok) throw new ApiError(result?.error || 'Unable to complete request', response.status);
  return result as T;
}
function queryParam(url: string, key: string) {
  const match = new RegExp('[?&]' + key + '=([^&#]*)').exec(url);
  if (!match) return '';
  try { return decodeURIComponent(match[1].replace(/\+/g, ' ')); } catch { return match[1]; }
}
function FoodPhoto({ item }: { item: MenuItem }) {
  const { styles } = useBrand();
  return item.image ? <Image source={{ uri: item.image }} style={styles.photo} resizeMode="cover" /> :
    <View style={[styles.photo, styles.photoFallback]}><Text style={styles.foodEmoji}>{emoji[item.category] || '🍽️'}</Text></View>;
}
function Action({ title, onPress, disabled = false }: { title: string; onPress: () => void; disabled?: boolean }) {
  const { colors, styles } = useBrand();
  return <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress} style={[styles.action, { backgroundColor: colors.forest }, disabled && styles.disabled]}><Text style={styles.actionText}>{title}</Text></Pressable>;
}
function CartIcon({ active }: { active: boolean }) {
  const { colors, styles, mode } = useBrand();
  const color = active ? (mode === 'dark' ? colors.accent : colors.forest) : '#89988e';
  return <View style={styles.cartIcon} accessibilityElementsHidden importantForAccessibility="no">
    <View style={[styles.cartHandle, { backgroundColor: color }]} />
    <View style={[styles.cartBasket, { borderColor: color }]} />
    <View style={[styles.cartRail, { backgroundColor: color }]} />
    <View style={[styles.cartWheel, { left: 10, backgroundColor: color }]} />
    <View style={[styles.cartWheel, { left: 21, backgroundColor: color }]} />
  </View>;
}
function PickupQr({ orderId }: { orderId: string }) {
  const { styles, colors, mode } = useBrand();
  const [qr, setQr] = useState<{ size: number; cells: number[] } | null>(null);
  const [qrError, setQrError] = useState('');
  useEffect(() => {
    let active = true;
    setQr(null); setQrError('');
    api<{ size: number; cells: number[] }>('pickup-qr/' + encodeURIComponent(orderId))
      .then(result => { if (active) setQr(result); })
      .catch(e => { if (active) setQrError(e instanceof Error ? e.message : 'Could not load pickup QR.'); });
    return () => { active = false; };
  }, [orderId]);
  if (qrError) return <Text style={styles.error}>{qrError}</Text>;
  if (!qr) return <ActivityIndicator color={mode === 'dark' ? colors.accent : colors.forest} />;
  const cell = Math.max(3, Math.floor(180 / (qr.size + 8)));
  const quiet = cell * 4;
  return <View style={[styles.qrCode, { padding: quiet }]}>
    {Array.from({ length: qr.size }).map((_, row) => <View key={row} style={{ flexDirection: 'row' }}>
      {qr.cells.slice(row * qr.size, (row + 1) * qr.size).map((on, col) => <View key={col} style={{ width: cell, height: cell, backgroundColor: on ? '#111111' : '#ffffff' }} />)}
    </View>)}
  </View>;
}
function SettingsIcon({ active }: { active: boolean }) {
  const { colors, mode } = useBrand();
  const color = active ? (mode === 'dark' ? colors.accent : colors.forest) : '#89988e';
  const knobBg = mode === 'dark' ? '#25282e' : '#ffffff';
  return <View style={baseStyles.settingsIcon} accessibilityElementsHidden importantForAccessibility="no">
    <View style={[baseStyles.sliderTrack, { top: 6, backgroundColor: color }]} />
    <View style={[baseStyles.sliderKnob, { top: 3, right: 3, borderColor: color, backgroundColor: knobBg }]} />
    <View style={[baseStyles.sliderTrack, { top: 13, backgroundColor: color }]} />
    <View style={[baseStyles.sliderKnob, { top: 10, left: 3, borderColor: color, backgroundColor: knobBg }]} />
    <View style={[baseStyles.sliderTrack, { top: 20, backgroundColor: color }]} />
    <View style={[baseStyles.sliderKnob, { top: 17, right: 6, borderColor: color, backgroundColor: knobBg }]} />
  </View>;
}
function useReducedMotion() {
  const [reduced, setReduced] = useState(true);
  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled().then(setReduced).catch(() => {});
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduced);
    return () => sub.remove();
  }, []);
  return reduced;
}
function EnterAnimation({ children, reduced, delay = 0, distance = 14 }: { children: React.ReactNode; reduced: boolean; delay?: number; distance?: number }) {
  const progress = useRef(new Animated.Value(reduced ? 1 : 0)).current;
  useEffect(() => {
    if (reduced) { progress.setValue(1); return; }
    const animation = Animated.timing(progress, { toValue: 1, duration: 280, delay, useNativeDriver: true });
    animation.start();
    return () => animation.stop();
  }, [progress, reduced, delay]);
  return <Animated.View style={{ opacity: progress, transform: [{ translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [distance, 0] }) }] }}>{children}</Animated.View>;
}
function CartMotionBar({ count, total, reduced, glass, onPress }: { count: number; total: number; reduced: boolean; glass: boolean; onPress: () => void }) {
  const { colors, styles } = useBrand();
  const pulse = useRef(new Animated.Value(1)).current;
  const previous = useRef(count);
  useEffect(() => {
    if (reduced || previous.current === count) { previous.current = count; return; }
    previous.current = count;
    const animation = Animated.sequence([
      Animated.timing(pulse, { toValue: 1.06, duration: 110, useNativeDriver: true }),
      Animated.spring(pulse, { toValue: 1, friction: 5, useNativeDriver: true })
    ]);
    animation.start();
    return () => animation.stop();
  }, [count, pulse, reduced]);
  return <EnterAnimation reduced={reduced} distance={24}><View style={[styles.cartBar, { backgroundColor: colors.forest }, glass && styles.cartBarGlass]}>
    {glass && <GlassView pointerEvents="none" glassEffectStyle="regular" colorScheme="dark" tintColor={colors.forest} style={StyleSheet.absoluteFill} />}
    <View style={styles.flex}><Animated.View style={{ transform: [{ scale: pulse }], alignSelf: 'flex-start' }}>
      <Text style={styles.cartBarCount}>{count} {count === 1 ? 'item' : 'items'}</Text><Text style={styles.cartBarTotal}>{rupees(total)}</Text>
    </Animated.View></View>
    <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [styles.cartBarButton, { backgroundColor: colors.accent }, pressed && styles.pressed]}><Text style={[styles.cartBarButtonText, { color: readableOn(colors.accent) }]}>Continue to payment →</Text></Pressable>
  </View></EnterAnimation>;
}
export default function App() {
  const systemScheme = useColorScheme();
  const [brand, setBrand] = useState<BrandSettings>(defaultBrand);
  const [prefs, setPrefsState] = useState<StudentPrefs>(defaultStudentPrefs);
  const [initialSession, setInitialSession] = useState<StudentSession | null>(null);
  const [initialEntry, setInitialEntry] = useState('');
  const [prefsLoaded, setPrefsLoaded] = useState(false);
  const prefsRef = useRef(prefs);
  const setPrefs = useCallback<React.Dispatch<React.SetStateAction<StudentPrefs>>>(value => {
    const next = typeof value === 'function' ? (value as (current: StudentPrefs) => StudentPrefs)(prefsRef.current) : value;
    prefsRef.current = next;
    setPrefsState(next);
    AsyncStorage.setItem(DEVICE_PREFS_KEY, JSON.stringify(next)).catch(() => {});
  }, []);
  useEffect(() => {
    let active = true;
    Promise.all([
      AsyncStorage.getItem(DEVICE_PREFS_KEY).catch(() => null),
      AsyncStorage.getItem(LAST_STUDENT_KEY).catch(() => null)
    ]).then(([rawPrefs, rawStudent]) => {
      if (!active) return;
      if (rawPrefs) {
        try {
          const next = normalizePrefs(JSON.parse(rawPrefs));
          prefsRef.current = next;
          setPrefsState(next);
        } catch {}
      }
      if (rawStudent) {
        try {
          const saved = JSON.parse(rawStudent);
          const savedStudent = asStudent(saved?.student);
          if (saved && typeof saved.token === 'string' && saved.token && savedStudent) {
            setInitialSession({ token: saved.token, student: savedStudent });
          } else {
            const legacyStudent = asStudent(saved);
            if (legacyStudent) setInitialEntry(legacyStudent.id);
          }
        } catch {}
      }
    }).finally(() => { if (active) setPrefsLoaded(true); });
    return () => { active = false; };
  }, []);
  const refreshBrand = useCallback(async () => {
    const value = await api<BrandSettings>('settings');
    setBrand(value);
  }, []);
  useEffect(() => {
    let active = true;
    const update = () => api<BrandSettings>('settings').then(value => { if (active) setBrand(value); }).catch(() => {});
    update();
    const timer = setInterval(update, 15000);
    return () => { active = false; clearInterval(timer); };
  }, []);
  const contextValue = useMemo(() => ({ brand, prefs }), [brand, prefs]);
  if (!prefsLoaded) return <View style={{ flex: 1, backgroundColor: systemScheme === 'dark' ? '#16181c' : '#f5f6f1' }} />;
  return <BrandContext.Provider value={contextValue}><CampusApp prefs={prefs} setPrefs={setPrefs} refreshBrand={refreshBrand} initialSession={initialSession} initialEntry={initialEntry} /></BrandContext.Provider>;
}
function CampusApp({ prefs, setPrefs, refreshBrand, initialSession, initialEntry }: { prefs: StudentPrefs; setPrefs: React.Dispatch<React.SetStateAction<StudentPrefs>>; refreshBrand: () => Promise<void>; initialSession: StudentSession | null; initialEntry: string }) {
  const { name, logo, systemScheme, colors, styles, mode } = useBrand();
  const [cartBarHeight, setCartBarHeight] = useState(80);
  const [navHeight, setNavHeight] = useState(72);
  const deviceReducedMotion = useReducedMotion();
  const reducedMotion = deviceReducedMotion || prefs.reduceMotion;
  const [prefsStatus, setPrefsStatus] = useState('');
  const [spendingRange, setSpendingRange] = useState<SpendingRange>('today');
  const [customFrom, setCustomFrom] = useState(() => shiftDays(-6));
  const [customTo, setCustomTo] = useState(() => shiftDays(0));
  const [spending, setSpending] = useState<SpendingData | null>(null);
  const [spendingLoading, setSpendingLoading] = useState(false);
  const [spendingError, setSpendingError] = useState('');
  const [showAllSpending, setShowAllSpending] = useState(false);
  const glassNavigation = Platform.OS === 'ios' && isGlassEffectAPIAvailable() && isLiquidGlassAvailable();
  const [session, setSession] = useState<StudentSession | null>(initialSession);
  const student = session?.student || null;
  const studentId = student?.id || '';
  const sessionToken = session?.token || '';
  const [entry, setEntry] = useState(initialEntry);
  const [password, setPassword] = useState('');
  const [loginBusy, setLoginBusy] = useState(false);
  const [loginError, setLoginError] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordError, setPasswordError] = useState('');
  const [passwordStatus, setPasswordStatus] = useState('');
  const [qrOrderId, setQrOrderId] = useState<string | null>(null);
  const [payOrderId, setPayOrderId] = useState<string | null>(null);
  const [cartPayMode, setCartPayMode] = useState<'counter' | 'online'>('counter');
  const [payMethod, setPayMethod] = useState<OnlinePayMethod>('UPI');
  const [upiId, setUpiId] = useState('');
  const [cardNumber, setCardNumber] = useState('');
  const [cardName, setCardName] = useState('');
  const [cardExpiry, setCardExpiry] = useState('');
  const [cardCvv, setCardCvv] = useState('');
  const [bank, setBank] = useState(onlineBanks[0]);
  const [payBusy, setPayBusy] = useState(false);
  const [payError, setPayError] = useState('');
  const [paymentConfig, setPaymentConfig] = useState<PaymentConfig>({ provider: 'demo', stripeEnabled: false, currency: 'INR', testMode: true, webhookConfigured: false });
  const [stripeCheckout, setStripeCheckout] = useState<{ order: Order; sessionId: string; url: string } | null>(null);
  const [stripeVerifying, setStripeVerifying] = useState(false);
  const stripeReturnHandled = useRef(false);
  const [tab, setTab] = useState<Tab>('menu');
  const [menu, setMenu] = useState<MenuItem[]>([]);
  const [category, setCategory] = useState('All');
  const [search, setSearch] = useState('');
  const menuScroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const lastMenuTap = useRef(0);
  const [cart, setCart] = useState<Record<string, number>>({});
  const [orderNote, setOrderNote] = useState('');
  const [pickupAt, setPickupAt] = useState<string | null>(null);
  const [favourites, setFavourites] = useState<string[]>([]);
  const [favouritesOnly, setFavouritesOnly] = useState(false);
  const [orders, setOrders] = useState<Order[]>([]);
  const [ordersLoading, setOrdersLoading] = useState(false);
  const [ordersError, setOrdersError] = useState('');
  const [orderFilter, setOrderFilter] = useState<OrderFilter>('all');
  const [today, setToday] = useState(() => shiftDays(0));
  const [alertStatus, setAlertStatus] = useState('');
  const previousItemStatus = useRef<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const loadMenu = useCallback(async () => {
    try { const data = await api<{ menu: MenuItem[] }>('menu'); setMenu(data.menu); setError(''); }
    catch { setError('Cannot reach the canteen. Check the connection and try again.'); }
    finally { setLoading(false); }
  }, []);
  const loadPaymentConfig = useCallback(async () => {
    try { const config = await api<PaymentConfig>('payments/config'); setPaymentConfig(config); return config; }
    catch { return null; }
  }, []);
  useEffect(() => { loadPaymentConfig(); }, [loadPaymentConfig]);
  const persistSession = useCallback((next: StudentSession | null) => {
    setSession(next);
    if (next) AsyncStorage.setItem(LAST_STUDENT_KEY, JSON.stringify(next)).catch(() => {});
    else AsyncStorage.removeItem(LAST_STUDENT_KEY).catch(() => {});
  }, []);
  async function signIn() {
    if (!entry.trim() || !password || loginBusy) return;
    setLoginBusy(true); setLoginError('');
    try {
      const result = await api<StudentSession>('students/login', 'POST', { studentId: entry.trim(), password });
      persistSession(result);
      setPassword('');
    }
    catch (e) { setLoginError(e instanceof Error ? e.message : 'Could not sign in.'); }
    finally { setLoginBusy(false); }
  }
  useEffect(() => {
    if (!sessionToken) return;
    let active = true;
    api<{ student: DemoStudent }>('students/me', 'GET', undefined, sessionToken)
      .then(result => {
        if (!active) return;
        const fresh = asStudent(result.student);
        if (!fresh) return;
        setSession(current => {
          if (!current || current.token !== sessionToken) return current;
          const currentStudent = current.student;
          if (currentStudent.id === fresh.id && currentStudent.name === fresh.name && currentStudent.department === fresh.department && currentStudent.year === fresh.year) return current;
          const next = { token: sessionToken, student: fresh };
          AsyncStorage.setItem(LAST_STUDENT_KEY, JSON.stringify(next)).catch(() => {});
          return next;
        });
      })
      .catch(e => {
        if (!active || !(e instanceof ApiError) || e.status !== 401) return;
        const expiredId = studentId;
        persistSession(null);
        setEntry(expiredId);
        setPassword('');
        setLoginError('Your session ended. Sign in again.');
      });
    return () => { active = false; };
  }, [sessionToken, persistSession]);
  useEffect(() => { loadMenu(); }, [loadMenu]);
  useEffect(() => {
    if (!studentId) { setFavourites([]); return; }
    let active = true;
    AsyncStorage.getItem(FAVOURITES_KEY).then(raw => {
      if (!active) return;
      let map: Record<string, string[]> = {};
      try { map = raw ? JSON.parse(raw) : {}; } catch {}
      setFavourites(Array.isArray(map[studentId]) ? map[studentId] : []);
    }).catch(() => {});
    return () => { active = false; };
  }, [studentId]);
  function toggleFavourite(id: string) {
    setFavourites(current => {
      const next = current.includes(id) ? current.filter(x => x !== id) : [...current, id];
      AsyncStorage.getItem(FAVOURITES_KEY).then(raw => {
        let map: Record<string, string[]> = {};
        try { map = raw ? JSON.parse(raw) : {}; } catch {}
        map[studentId] = next;
        return AsyncStorage.setItem(FAVOURITES_KEY, JSON.stringify(map));
      }).catch(() => {});
      return next;
    });
  }
  useEffect(() => {
    if (!studentId) { setPrefsStatus(''); return; }
    let active = true;
    api<StudentPrefs>('students/' + encodeURIComponent(studentId) + '/preferences')
      .then(value => {
        if (!active) return;
        const normalizedMode = (value.mode as string) === 'canteen' ? 'system' : value.mode;
        setPrefs({ mode: normalizedMode, reduceMotion: Boolean(value.reduceMotion) });
      })
      .catch(() => {});
    return () => { active = false; };
  }, [studentId, setPrefs]);
  const loadSpending = useCallback(async (range: SpendingRange = spendingRange, fromInput = customFrom, toInput = customTo) => {
    if (!studentId) { setSpending(null); setSpendingError(''); return; }
    let query = '';
    const todayStr = shiftDays(0);
    if (range === 'today') query = '?from=' + todayStr + '&to=' + todayStr;
    else if (range === '7d') query = '?from=' + shiftDays(-6) + '&to=' + todayStr;
    else if (range === '30d') query = '?from=' + shiftDays(-29) + '&to=' + todayStr;
    else if (range === 'custom') {
      const f = fromInput.trim();
      const t = toInput.trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(f) || !/^\d{4}-\d{2}-\d{2}$/.test(t)) {
        setSpendingError('Enter dates as YYYY-MM-DD.');
        return;
      }
      if (f > t) {
        setSpendingError('Start date must be on or before end date.');
        return;
      }
      query = '?from=' + encodeURIComponent(f) + '&to=' + encodeURIComponent(t);
    }
    setSpendingLoading(true);
    setSpendingError('');
    try {
      const data = await api<SpendingData>('students/' + encodeURIComponent(studentId) + '/orders' + query);
      setSpending(data);
    } catch (e) {
      setSpendingError(e instanceof Error ? e.message : 'Could not load spending history.');
    } finally {
      setSpendingLoading(false);
    }
  }, [studentId, spendingRange, customFrom, customTo]);
  useEffect(() => {
    if (!studentId) { setSpending(null); setSpendingError(''); setShowAllSpending(false); return; }
    if (spendingRange !== 'custom') loadSpending(spendingRange);
  }, [studentId, spendingRange, tab, loadSpending]);
  async function updatePrefs(patch: Partial<StudentPrefs>) {
    const merged: StudentPrefs = { ...prefs, ...patch };
    setPrefs(merged);
    if (!studentId) return;
    setPrefsStatus('Saving…');
    try {
      const saved = await api<StudentPrefs>('students/' + encodeURIComponent(studentId) + '/preferences', 'PUT', merged);
      setPrefs({ ...defaultStudentPrefs, mode: saved.mode, reduceMotion: Boolean(saved.reduceMotion) });
      setPrefsStatus('Saved for ' + studentId);
    } catch (e) {
      setPrefsStatus(e instanceof Error ? e.message : 'Could not save settings.');
    }
  }
  function switchStudent() {
    const token = sessionToken;
    persistSession(null);
    setEntry(''); setPassword(''); setLoginError('');
    setCurrentPassword(''); setNewPassword(''); setConfirmPassword(''); setPasswordError(''); setPasswordStatus('');
    setCart({}); setOrderNote(''); setPickupAt(null); setCartPayMode('counter'); setFavouritesOnly(false); setOrders([]);
    setPayOrderId(null); setPayBusy(false); setPayMethod('UPI'); setUpiId(''); setCardNumber(''); setCardName(''); setCardExpiry(''); setCardCvv(''); setBank(onlineBanks[0]); setPayError('');
    setOrdersLoading(false); setOrdersError(''); setOrderFilter('all');
    setPrefsStatus(''); setSpending(null); setSpendingError(''); setSpendingRange('today'); setShowAllSpending(false); setTab('menu');
    if (token) api('students/logout', 'POST', undefined, token).catch(() => {});
  }
  async function changePassword() {
    if (!sessionToken || passwordBusy) return;
    setPasswordError(''); setPasswordStatus('');
    if (newPassword.length < 6) { setPasswordError('New password must be at least 6 characters.'); return; }
    if (newPassword !== confirmPassword) { setPasswordError('New passwords do not match.'); return; }
    setPasswordBusy(true);
    try {
      await api('students/me/password', 'PUT', { currentPassword, newPassword }, sessionToken);
      setCurrentPassword(''); setNewPassword(''); setConfirmPassword('');
      setPasswordStatus('Password updated. You stay signed in on this device.');
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        persistSession(null);
        setCurrentPassword(''); setNewPassword(''); setConfirmPassword('');
        setEntry(studentId);
        setLoginError('Your session ended. Sign in again.');
      } else {
        setPasswordError(e instanceof Error ? e.message : 'Could not update password.');
      }
    } finally { setPasswordBusy(false); }
  }
  async function pullRefresh() {
    if (refreshing) return;
    setRefreshing(true);
    try {
      if (tab === 'orders') {
        try { setOrders(await loadTodayOrders(studentId, today)); setOrdersError(''); }
        catch (e) { setOrdersError(e instanceof Error ? e.message : 'Could not load today\'s orders.'); }
      } else await loadMenu();
    } finally { setRefreshing(false); }
  }
  useEffect(() => {
    if (!studentId) return;
    const timer = setInterval(loadMenu, 15000);
    return () => clearInterval(timer);
  }, [studentId, loadMenu]);
  useEffect(() => {
    const syncDay = () => setToday(shiftDays(0));
    const timer = setInterval(syncDay, 30000);
    const subscription = AppState.addEventListener('change', state => { if (state === 'active') syncDay(); });
    return () => { clearInterval(timer); subscription.remove(); };
  }, []);
  const loadTodayOrders = useCallback(async (id: string, day: string) => {
    const data = await api<SpendingData>('students/' + encodeURIComponent(id) + '/orders?from=' + day + '&to=' + day);
    return data.orders;
  }, []);
  useEffect(() => {
    if (!studentId) { previousItemStatus.current = {}; setOrders([]); setOrdersError(''); setOrdersLoading(false); return; }
    let active = true;
    previousItemStatus.current = {};
    setOrders([]);
    setOrdersError('');
    ensureNotificationPermission();
    const refresh = async (showSpinner: boolean) => {
      if (showSpinner) setOrdersLoading(true);
      try {
        const list = await loadTodayOrders(studentId, today);
        if (!active) return;
        const previous = previousItemStatus.current;
        const next: Record<string, string> = {};
        for (const order of list) {
          const readyNow = (order.items || []).filter(item => {
            const old = previous[order.id + ':' + item.id];
            return item.status === 'Prepared' && old && old !== 'Prepared' && old !== 'Collected';
          });
          if (readyNow.length) void notifyItemsReady(order, readyNow);
          for (const item of order.items || []) next[order.id + ':' + item.id] = item.status || 'New';
        }
        previousItemStatus.current = next;
        setOrders(list); setOrdersError('');
      } catch (e) {
        if (active) setOrdersError(e instanceof Error ? e.message : 'Could not load today\'s orders.');
      } finally {
        if (active && showSpinner) setOrdersLoading(false);
      }
    };
    refresh(true);
    const timer = setInterval(() => refresh(false), 6000);
    return () => { active = false; clearInterval(timer); };
  }, [studentId, today, loadTodayOrders]);
  const filteredOrders = useMemo(() => orders.filter(o => matchesOrderFilter(o, orderFilter)), [orders, orderFilter]);
  const shown = useMemo(() => menu.filter(i => (category === 'All' || i.category === category) && (!favouritesOnly || favourites.includes(i.id)) && `${i.name} ${i.category} ${i.description || ''}`.toLowerCase().includes(search.toLowerCase())), [menu, category, search, favouritesOnly, favourites]);
  const lines = menu.filter(i => (cart[i.id] || 0) > 0);
  const count = lines.reduce((n, i) => n + cart[i.id], 0);
  const total = lines.reduce((n, i) => n + i.price * cart[i.id], 0);
  const cartKitchens = new Set(lines.map(i => i.kitchenId));
  const addOns = (() => {
    if (!lines.length) return [] as MenuItem[];
    const available = menu.filter(i => i.stock > 0 && !(cart[i.id] > 0));
    const otherKitchens = available.filter(i => !cartKitchens.has(i.kitchenId));
    const sameKitchen = available.filter(i => cartKitchens.has(i.kitchenId) && !lines.some(l => l.category === i.category));
    return [...otherKitchens, ...sameKitchen].slice(0, 4);
  })();
  const pickupSlots = (() => {
    const slots: Date[] = [];
    const d = new Date(Date.now() + 25 * 60000);
    d.setSeconds(0, 0);
    d.setMinutes(Math.ceil(d.getMinutes() / 30) * 30);
    for (let i = 0; i < 4; i++) slots.push(new Date(d.getTime() + i * 30 * 60000));
    return slots;
  })();
  function resetPayForm() {
    setPayMethod('UPI'); setUpiId(''); setCardNumber(''); setCardName(''); setCardExpiry(''); setCardCvv(''); setBank(onlineBanks[0]); setPayError('');
  }
  function openOnlinePay(orderId: string) {
    resetPayForm(); setPayOrderId(orderId); setQrOrderId(null); setTab('orders');
    loadPaymentConfig();
  }
  function closeOnlinePay() {
    if (payBusy || stripeVerifying) return;
    setPayOrderId(null); setPayError('');
  }
  function finishPaymentSuccess(updated: Order) {
    setOrders(current => current.map(o => o.id === updated.id ? updated : o));
    setPayOrderId(null); setPayError(''); setCartPayMode('counter'); resetPayForm();
    setStripeCheckout(null);
    setQrOrderId(updated.id);
    loadSpending();
    Alert.alert('Payment successful', 'Order #' + updated.number + ' is paid' + (updated.paymentMethod ? ' via ' + updated.paymentMethod : '') + '. Show your pickup QR to canteen staff when it is ready.');
  }
  function selectTab(next: Tab) {
    if (next === 'menu') {
      const now = Date.now();
      if (now - lastMenuTap.current < 350) {
        setCategory('All'); setSearch('');
        menuScroll.current?.scrollTo({ y: 0, animated: !reducedMotion });
        lastMenuTap.current = 0;
      } else lastMenuTap.current = now;
    } else lastMenuTap.current = 0;
    setTab(next);
  }
  function quantity(item: MenuItem, delta: number) {
    setCart(c => ({ ...c, [item.id]: Math.max(0, Math.min(item.stock, (c[item.id] || 0) + delta)) }));
  }
  function clearCart() {
    setCart({}); setOrderNote(''); setPickupAt(null); setCartPayMode('counter');
  }
  function reorder(order: Order) {
    const next = { ...cart };
    let added = 0, skipped = 0;
    for (const line of order.items || []) {
      const current = menu.find(m => m.id === line.id);
      if (!current || current.stock < 1) { skipped++; continue; }
      const before = next[current.id] || 0;
      const target = Math.min(current.stock, before + Math.max(1, line.quantity));
      if (target > before) added++;
      next[current.id] = target;
    }
    if (!added) { Alert.alert('Nothing to reorder', 'Those items are no longer available on the menu.'); return; }
    setCart(next); setTab('cart');
    if (skipped) Alert.alert('Some items unavailable', skipped + (skipped === 1 ? ' item is' : ' items are') + ' no longer available and was left out of your cart.');
  }
  async function placeOrder() {
    if (busy || !count) return;
    const payOnlineAfter = cartPayMode === 'online';
    setBusy(true);
    try {
      const order = await api<Order>('orders', 'POST', { studentId, items: lines.map(i => ({ id: i.id, quantity: cart[i.id] })), note: orderNote.trim(), ...(pickupAt ? { pickupAt } : {}) });
      setOrders(o => [order, ...o.filter(existing => existing.id !== order.id)]); setOrderFilter('all'); clearCart(); setTab('orders');
      if (payOnlineAfter) { resetPayForm(); setPayOrderId(order.id); }
      loadSpending();
    } catch (e) { Alert.alert('Order could not be placed', e instanceof Error ? e.message : 'Please try again.'); }
    finally { setBusy(false); }
  }
  async function payOnline(order: Order) {
    if (payBusy || !sessionToken) return;
    setPayBusy(true); setPayError('');
    try {
      const payload = payMethod === 'UPI' ? { method: 'UPI', upiId: upiId.trim() }
        : payMethod === 'Card' ? { method: 'Card', cardNumber, cardName: cardName.trim(), expiry: cardExpiry.trim(), cvv: cardCvv }
        : { method: 'NetBanking', bank };
      const updated = await api<Order>('orders/' + order.id + '/pay-online', 'POST', payload, sessionToken);
      finishPaymentSuccess(updated);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        persistSession(null); setPayOrderId(null);
        setEntry(studentId);
        setLoginError('Your session ended. Sign in again.');
        return;
      }
      setPayError(e instanceof Error ? e.message : 'Payment could not be completed.');
    } finally { setPayBusy(false); }
  }
  async function startStripeCheckout(order: Order) {
    if (payBusy || stripeVerifying || !sessionToken) return;
    setPayBusy(true); setPayError('');
    try {
      const result = await api<StripeStartResult>('orders/' + order.id + '/pay-online/stripe', 'POST', undefined, sessionToken);
      if ('alreadyPaid' in result) { finishPaymentSuccess(result.order); return; }
      stripeReturnHandled.current = false;
      setStripeCheckout({ order, sessionId: result.sessionId, url: result.url });
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        persistSession(null); setPayOrderId(null);
        setEntry(studentId);
        setLoginError('Your session ended. Sign in again.');
        return;
      }
      setPayError(e instanceof Error ? e.message : 'Could not start Stripe Checkout.');
    } finally { setPayBusy(false); }
  }
  function closeStripeCheckout() {
    if (!stripeCheckout) return;
    setStripeCheckout(null);
    setPayError('Stripe Checkout was closed. Your order is still unpaid.');
  }
  async function handleStripeReturn(url: string, order: Order, fallbackSessionId: string) {
    if (stripeReturnHandled.current) return;
    stripeReturnHandled.current = true;
    const result = queryParam(url, 'result');
    const sessionId = queryParam(url, 'session_id') || fallbackSessionId;
    if (result === 'cancelled' || !sessionId) {
      setStripeCheckout(null);
      setPayError('Stripe Checkout was cancelled. Your order is still unpaid.');
      return;
    }
    setStripeCheckout(null);
    setStripeVerifying(true); setPayError('');
    try {
      const updated = await api<Order>('orders/' + order.id + '/pay-online/stripe/verify', 'POST', { sessionId }, sessionToken);
      finishPaymentSuccess(updated);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        persistSession(null); setPayOrderId(null);
        setEntry(studentId);
        setLoginError('Your session ended. Sign in again.');
        return;
      }
      setPayError(e instanceof Error ? e.message : 'Could not confirm Stripe payment. Refresh your orders or pay at the counter.');
    } finally { setStripeVerifying(false); }
  }
  function Stepper({ item }: { item: MenuItem }) {
    const q = cart[item.id] || 0;
    return q ? <View style={styles.stepper}><Pressable onPress={() => quantity(item, -1)}><Text style={styles.stepText}>−</Text></Pressable><Text style={styles.stepText}>{q}</Text><Pressable onPress={() => quantity(item, 1)}><Text style={styles.stepText}>+</Text></Pressable></View> :
      <Pressable disabled={!item.stock} onPress={() => quantity(item, 1)} style={[styles.add, !item.stock && styles.disabled]}><Text style={styles.addText}>{item.stock ? '+ Add' : 'Sold out'}</Text></Pressable>;
  }
  const headerIconBg = mode === 'dark' ? colors.forest : colors.accent;
  const headerIconColor = readableOn(headerIconBg);
  if (!studentId) return <SafeAreaView style={[styles.safe, { backgroundColor: colors.bg }]}><StatusBar style={mode === 'dark' ? 'light' : 'dark'} /><KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.login}>
    <View style={[styles.brandMark, { backgroundColor: colors.accent }]}>{logo ? <Image source={{ uri: logo }} style={styles.brandLogo} resizeMode="contain" /> : <Text style={styles.brandEmoji}>🍽️</Text>}</View>
    <Text style={styles.eyebrow}>{name.toUpperCase()}</Text><Text style={styles.loginTitle}>Your next meal, ready ahead.</Text>
    <Text style={styles.sub}>Browse the canteen menu and place a pickup order.</Text>
    <Text style={styles.label}>Student ID</Text><TextInput value={entry} onChangeText={setEntry} autoCapitalize="characters" autoCorrect={false} placeholder="e.g. STU1024" style={styles.input} maxLength={40} />
    <Text style={styles.label}>Password</Text><TextInput value={password} onChangeText={setPassword} secureTextEntry autoCapitalize="none" autoCorrect={false} placeholder="Enter your password" style={styles.input} maxLength={100} onSubmitEditing={signIn} />
    {loginError ? <Text style={styles.error}>{loginError}</Text> : null}
    <Action title={loginBusy ? 'Signing in…' : 'Sign in'} disabled={!entry.trim() || !password || loginBusy} onPress={signIn} />
    <Text style={styles.note}>Demo logins · STU1024, STU1081, STU1036 or STU1102 with password student123. You stay signed in on this device until you switch student ID.</Text>
  </KeyboardAvoidingView></SafeAreaView>;
  return <SafeAreaView style={[styles.safe, { backgroundColor: colors.bg }]}><StatusBar style={mode === 'dark' ? 'light' : 'dark'} />
    <View style={styles.header}><View style={styles.brandHeader}>{logo ? <Image source={{ uri: logo }} style={styles.headerLogo} resizeMode="contain" /> : null}<View style={styles.flex}><Text style={styles.eyebrow}>{name.toUpperCase()}</Text><Text style={styles.title}>{tab === 'menu' ? 'Food menu' : tab === 'cart' ? 'Your cart' : tab === 'orders' ? 'Your orders' : 'Settings'}</Text></View></View>
      <View style={styles.headerActions}>
      <Pressable accessibilityRole="button" accessibilityLabel="Open settings" onPress={() => setTab('settings')} style={[styles.avatar, { backgroundColor: headerIconBg }]}><Text style={[styles.avatarText, { color: headerIconColor }]}>{student?.name.split(' ').map(n => n[0]).join('').slice(0, 2)}</Text></Pressable>
      </View>
    </View>
    {tab === 'menu' && <View style={styles.homeWrap}>
      <View pointerEvents="none" style={styles.homeDecor}>
        <View style={[styles.decorBlob, { width: 250, height: 250, top: -80, right: -90, backgroundColor: colors.accent, opacity: 0.38 }]} />
        <View style={[styles.decorBlob, { width: 180, height: 180, top: 150, left: -80, backgroundColor: colors.forest, opacity: 0.09 }]} />
        <View style={[styles.decorBlob, { width: 130, height: 130, top: 330, right: -30, backgroundColor: colors.accent, opacity: 0.26 }]} />
        <View style={[styles.decorBlob, { width: 90, height: 90, top: 470, left: -24, backgroundColor: colors.forest, opacity: 0.06 }]} />
      </View>
      <ScrollView ref={menuScroll} contentContainerStyle={[styles.scroll, { paddingBottom: count > 0 ? 92 + cartBarHeight + 16 : 20 + navHeight + 16 }]} keyboardShouldPersistTaps="handled" refreshControl={<RefreshControl refreshing={refreshing} onRefresh={pullRefresh} tintColor={mode === 'dark' ? colors.accent : colors.forest} colors={[colors.forest]} />}>
      <View style={[styles.hero, { backgroundColor: colors.forest }]}>
        <View pointerEvents="none" style={[styles.heroBlob, { backgroundColor: colors.accent, opacity: 0.16 }]} />
        <View pointerEvents="none" style={[styles.heroBlobSmall, { backgroundColor: colors.accent, opacity: 0.24 }]} />
        <View pointerEvents="none" style={[styles.heroRing, { borderColor: colors.accent, opacity: 0.22 }]} />
        <Text style={[styles.heroKicker, { color: colors.accent }]}>ORDER AHEAD</Text><Text style={styles.heroTitle}>Skip the lunch queue.</Text><Text style={styles.heroSub}>Choose your meal and collect at the canteen.</Text>
        {!!favourites.length && <Pressable accessibilityRole="button" onPress={() => setFavouritesOnly(true)} style={[styles.heroFavPill, { backgroundColor: colors.accent }]}><Text style={[styles.heroFavText, { color: readableOn(colors.accent) }]}>♥ {favourites.length} favourite{favourites.length === 1 ? '' : 's'}</Text></Pressable>}
      </View>
      <TextInput style={styles.input} placeholder="Search food" placeholderTextColor="#89988e" value={search} onChangeText={setSearch} />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
        {[...new Set([...categories, ...menu.map(i => i.category)])].map(c => <Pressable key={c} onPress={() => setCategory(c)} style={[styles.chip, category === c && styles.chipActive, category === c && { backgroundColor: colors.accent, borderColor: colors.accent }]}><Text style={[styles.chipText, category === c && styles.chipTextActive, category === c && { color: readableOn(colors.accent) }]}>{c}</Text></Pressable>)}
        <Pressable onPress={() => setFavouritesOnly(v => !v)} style={[styles.chip, favouritesOnly && styles.chipActive, favouritesOnly && { backgroundColor: colors.accent, borderColor: colors.accent }]}><Text style={[styles.chipText, favouritesOnly && styles.chipTextActive, favouritesOnly && { color: readableOn(colors.accent) }]}>♥ Favourites{favourites.length ? ' · ' + favourites.length : ''}</Text></Pressable>
      </ScrollView>
      <Text style={styles.sectionTitle}>Explore menu</Text>
      {loading ? <ActivityIndicator color={mode === 'dark' ? colors.accent : colors.forest} /> : error ? <View><Text style={styles.error}>{error}</Text><Action title="Retry" onPress={loadMenu} /></View> :
        <View style={styles.grid}>{shown.map((item, index) => {
          const isFav = favourites.includes(item.id);
          return <View key={item.id} style={styles.card}><EnterAnimation reduced={reducedMotion} delay={Math.min(index, 5) * 35}><FoodPhoto item={item} /><View style={styles.cardBody}>
            <View style={styles.cardTopRow}><Text style={styles.category}>{item.category}</Text><Pressable accessibilityRole="button" accessibilityLabel={isFav ? 'Remove from favourites' : 'Add to favourites'} hitSlop={8} onPress={() => toggleFavourite(item.id)}><Text style={[styles.favIcon, { color: isFav ? (mode === 'dark' ? colors.accent : colors.forest) : '#89988e' }]}>{isFav ? '♥' : '♡'}</Text></Pressable></View>
            <Text style={styles.itemName}>{item.name}</Text>
            {!!item.description && <Text style={styles.itemDescription} numberOfLines={2}>{item.description}</Text>}
            <Text style={styles.price}>{rupees(item.price)}</Text><Stepper item={item} />
          </View></EnterAnimation></View>;
        })}</View>}
      {!loading && !error && !shown.length && <Text style={styles.sub}>{favouritesOnly ? 'No favourites yet. Tap ♡ on a dish to save it here.' : 'No matching items.'}</Text>}
      </ScrollView>
    </View>}
    {tab === 'cart' && <ScrollView contentContainerStyle={[styles.scroll, { paddingBottom: 20 + navHeight + 16 }]} keyboardShouldPersistTaps="handled">
      {!lines.length ? <Text style={styles.sub}>Your cart is empty. Add food from the menu.</Text> : <>
        <View style={styles.total}><Text style={styles.sectionTitle}>{count} {count === 1 ? 'item' : 'items'}</Text><Pressable accessibilityRole="button" onPress={clearCart} style={styles.clearCartButton}><Text style={[styles.clearCartText, { color: mode === 'dark' ? colors.accent : colors.forest }]}>Clear cart</Text></Pressable></View>
        {lines.map(item => <View key={item.id} style={styles.cartRow}><View style={styles.flex}><Text style={styles.itemName}>{item.name}</Text><Text style={styles.sub}>{rupees(item.price)} each</Text></View><Stepper item={item} /></View>)}
        <View style={styles.pickupBox}>
          <Text style={styles.label}>Pickup time</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
            <Pressable accessibilityRole="button" accessibilityState={{ selected: pickupAt === null }} onPress={() => setPickupAt(null)} style={[styles.chip, pickupAt === null && styles.chipActive, pickupAt === null && { backgroundColor: colors.accent, borderColor: colors.accent }]}><Text style={[styles.chipText, pickupAt === null && styles.chipTextActive, pickupAt === null && { color: readableOn(colors.accent) }]}>ASAP</Text></Pressable>
            {pickupSlots.map(slot => {
              const iso = slot.toISOString();
              const active = pickupAt === iso;
              return <Pressable key={iso} accessibilityRole="button" accessibilityState={{ selected: active }} onPress={() => setPickupAt(iso)} style={[styles.chip, active && styles.chipActive, active && { backgroundColor: colors.accent, borderColor: colors.accent }]}><Text style={[styles.chipText, active && styles.chipTextActive, active && { color: readableOn(colors.accent) }]}>{clockTime(iso)}</Text></Pressable>;
            })}
          </ScrollView>
          <Text style={styles.note}>{pickupAt ? 'Kitchen will aim for pickup around ' + clockTime(pickupAt) + '.' : 'ASAP — the kitchen starts preparing right away.'}</Text>
        </View>
        <Text style={styles.label}>Order note (optional)</Text>
        <TextInput value={orderNote} onChangeText={setOrderNote} placeholder="e.g. less spicy, no onion" placeholderTextColor="#89988e" style={[styles.input, styles.noteInput]} maxLength={200} multiline />
        <View style={styles.total}><Text style={styles.sectionTitle}>Total</Text><Text style={styles.sectionTitle}>{rupees(total)}</Text></View>
        <View style={styles.pickupBox}>
          <Text style={styles.label}>Payment</Text>
          <View style={styles.segmentRow}>
            {([['counter', 'Pay at counter'], ['online', 'Pay online']] as const).map(([value, label]) => {
              const active = cartPayMode === value;
              return <Pressable key={value} accessibilityRole="button" accessibilityState={{ selected: active }} onPress={() => setCartPayMode(value)} style={[styles.segment, active && { backgroundColor: colors.forest, borderColor: colors.forest }]}>
                <Text style={[styles.segmentText, active && { color: readableOn(colors.forest), fontWeight: '800' }]}>{label}</Text>
              </Pressable>;
            })}
          </View>
          <Text style={styles.note}>{cartPayMode === 'online' ? (paymentConfig.provider === 'stripe' ? 'Pay securely after placing the order via Stripe Checkout' + (paymentConfig.testMode ? ' (test mode — no real money is charged).' : '.') : 'Pay in the app after placing the order via UPI, card or net banking (demo payment — no real money is charged).') : 'Cash at billing counter · Your order goes straight to the kitchen. Pay when you arrive to collect it.'}</Text>
        </View>
        <Action title={busy ? 'Placing order…' : cartPayMode === 'online' ? 'Place order & pay online · ' + rupees(total) : 'Place order · ' + rupees(total)} disabled={busy} onPress={placeOrder} />
        {!!addOns.length && <View style={styles.addOnsBox}>
          <Text style={styles.sectionTitle}>Goes well with</Text>
          <Text style={styles.note}>Suggested add-ons from the canteen menu.</Text>
          {addOns.map(item => <View key={item.id} style={styles.addOnRow}>
            <View style={styles.flex}><Text style={styles.itemName}>{item.name}</Text><Text style={styles.sub}>{rupees(item.price)} · {kitchenLabels[item.kitchenId] || item.category}</Text></View>
            <Pressable accessibilityRole="button" onPress={() => quantity(item, 1)} style={[styles.addOnButton, { backgroundColor: colors.forest }]}><Text style={[styles.addOnButtonText, { color: readableOn(colors.forest) }]}>+ Add</Text></Pressable>
          </View>)}
        </View>}
      </>}
    </ScrollView>}
    {tab === 'orders' && <ScrollView contentContainerStyle={[styles.scroll, { paddingBottom: 20 + navHeight + 16 }]} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={pullRefresh} tintColor={mode === 'dark' ? colors.accent : colors.forest} colors={[colors.forest]} />}>
      <View style={styles.total}>
        <Text style={styles.sectionTitle}>Today</Text>
        {ordersLoading && <ActivityIndicator size="small" color={mode === 'dark' ? colors.accent : colors.forest} />}
      </View>
      <Text style={styles.note}>
        {shortDate(today)}
        {orders.length > 0 ? ' · ' + orders.length + (orders.length === 1 ? ' order' : ' orders') + ' · ' + rupees(orders.reduce((n, o) => n + Number(o.total || 0), 0)) : ' · starts fresh each day'}
      </Text>
      {!!ordersError && <Text style={styles.error}>{ordersError}</Text>}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
        {orderFilters.map(([key, label]) => {
          const active = orderFilter === key;
          const count = key === 'all' ? orders.length : orders.filter(o => matchesOrderFilter(o, key)).length;
          return <Pressable key={key} accessibilityRole="button" accessibilityState={{ selected: active }} onPress={() => setOrderFilter(key)}
            style={[styles.chip, active && styles.chipActive, active && { backgroundColor: colors.accent, borderColor: colors.accent }]}>
            <Text style={[styles.chipText, active && styles.chipTextActive, active && { color: readableOn(colors.accent) }]}>{label}{count > 0 ? ' · ' + count : ''}</Text>
          </Pressable>;
        })}
      </ScrollView>
      {!ordersLoading && !ordersError && !orders.length && <Text style={styles.sub}>No orders yet today. Add food from the menu to place one.</Text>}
      {!!orders.length && !filteredOrders.length && !ordersLoading && <Text style={styles.sub}>No {orderFilters.find(([key]) => key === orderFilter)?.[1].toLowerCase()} orders today.</Text>}
      {filteredOrders.map(o => {
        const canPayOnline = o.payment !== 'Paid' && o.status !== 'Closed';
        const checkingOut = payOrderId === o.id && canPayOnline;
        return <View key={o.id} style={styles.orderCard}><View style={styles.total}><Text style={styles.sectionTitle}>#{o.number}</Text><Text style={[styles.status, o.status === 'Closed' && { backgroundColor: mode === 'dark' ? '#3a3f48' : '#eceee8', color: mode === 'dark' ? '#c3cad4' : '#5b665f' }]}>{o.status}</Text></View>
        {!!o.createdAt && <Text style={styles.note}>Ordered at {clockTime(o.createdAt)}</Text>}
        {!!o.pickupAt && <Text style={styles.note}>Pickup time: {clockTime(o.pickupAt)}</Text>}
        {!!o.note && <Text style={styles.note}>Note: {o.note}</Text>}
        {o.items.map(i => <Text key={i.id} style={styles.sub}>{i.quantity} × {i.name}{i.status === 'Prepared' ? ' · Ready' : i.status === 'Collected' ? ' · Picked up' : ''}</Text>)}
        <Text style={styles.price}>{rupees(o.total)} · {o.payment}{o.paymentMethod ? ' · ' + o.paymentMethod : ''}</Text>
        {!!readyEstimate(o) && <Text style={styles.sub}>Estimated ready: {readyEstimate(o)}</Text>}
        {o.status === 'Closed' ? <Text style={styles.note}>Closed automatically at the end of the day. It stays in Transaction history.</Text> : <>
          {o.status === 'Preparing' && !!itemNames(o, ['Prepared']) && <Text style={styles.note}>Ready now: {itemNames(o, ['Prepared'])} — {o.payment === 'Paid' ? 'show your pickup QR to canteen staff to collect.' : 'pay online in the app or at the billing counter when you arrive.'}</Text>}
          {o.status !== 'Collected' && !!itemNames(o, ['Collected']) && <Text style={styles.note}>Picked up: {itemNames(o, ['Collected'])}</Text>}
          {o.payment !== 'Paid' && <Text style={styles.note}>{o.status === 'Ready' ? 'Your food is ready — pay online in the app or at the billing counter, then show your pickup QR to staff.' : 'Kitchen is preparing your order. Pay online in the app or at the billing counter when you arrive.'}</Text>}
          {o.status === 'Ready' && o.payment === 'Paid' && <Text style={styles.note}>Ready for pickup — show your pickup QR to canteen staff to hand over.</Text>}
        </>}
        {o.payment === 'Paid' && <Text style={styles.note}>{o.paymentChannel === 'Online' ? 'Paid online' : 'Paid at billing counter'}{o.paymentMethod ? ' · ' + o.paymentMethod : ''}{o.paymentDetail ? ' · ' + o.paymentDetail : ''}</Text>}
        {o.transactionId && <Text style={styles.note}>Transaction ID: {o.transactionId}</Text>}
        <View style={styles.orderActionsRow}>
          <Pressable accessibilityRole="button" onPress={() => reorder(o)} style={[styles.outlineButton, styles.smallButton, { borderColor: mode === 'dark' ? '#4f5662' : '#cfd7cb' }]}><Text style={[styles.outlineButtonText, { color: mode === 'dark' ? '#f1f3f6' : colors.forest }]}>Reorder</Text></Pressable>
          {canPayOnline && <Pressable accessibilityRole="button" onPress={() => checkingOut ? closeOnlinePay() : openOnlinePay(o.id)} style={styles.payOnlineButton}><Text style={[styles.payOnlineButtonText, { color: readableOn(colors.forest) }]}>{checkingOut ? 'Close payment' : 'Pay online'}</Text></Pressable>}
          {o.payment === 'Paid' && o.status !== 'Collected' && o.status !== 'Closed' && <Pressable accessibilityRole="button" onPress={() => setQrOrderId(current => current === o.id ? null : o.id)} style={[styles.outlineButton, styles.smallButton, { borderColor: mode === 'dark' ? '#4f5662' : '#cfd7cb' }]}><Text style={[styles.outlineButtonText, { color: mode === 'dark' ? '#f1f3f6' : colors.forest }]}>{qrOrderId === o.id ? 'Hide pickup QR' : 'Show pickup QR'}</Text></Pressable>}
        </View>
        {checkingOut && <View style={styles.checkoutCard}>
          <View style={styles.total}><Text style={styles.sectionTitle}>{paymentConfig.provider === 'stripe' ? 'Pay online with Stripe' : 'Pay online'}</Text><Text style={styles.price}>{rupees(o.total)}</Text></View>
          {paymentConfig.provider === 'stripe' ? <>
            <Text style={styles.note}>Order #{o.number} · {paymentConfig.testMode ? 'Stripe test mode — no real money is charged.' : 'Secure payment via Stripe Checkout.'} You will finish payment on Stripe's hosted checkout page; your card details never touch this app or the canteen server.</Text>
            {!!payError && <Text style={styles.error}>{payError}</Text>}
            <Action title={payBusy ? 'Starting Stripe Checkout…' : stripeVerifying ? 'Confirming payment…' : 'Continue to Stripe Checkout'} disabled={payBusy || stripeVerifying} onPress={() => startStripeCheckout(o)} />
            <Pressable accessibilityRole="button" disabled={payBusy || stripeVerifying} onPress={closeOnlinePay} style={[styles.outlineButton, { borderColor: mode === 'dark' ? '#4f5662' : '#cfd7cb' }]}><Text style={[styles.outlineButtonText, { color: mode === 'dark' ? '#f1f3f6' : colors.forest }]}>Cancel</Text></Pressable>
            {paymentConfig.testMode && <Text style={styles.note}>Stripe test card: 4242 4242 4242 4242 · any future expiry · any 3-digit CVC · any postal code.</Text>}
          </> : <>
            <Text style={styles.note}>Order #{o.number} · Demo online payment — no real money is charged and full card details are never stored.</Text>
            <View style={styles.segmentRow}>
              {payMethods.map(([value, label]) => {
                const active = payMethod === value;
                return <Pressable key={value} accessibilityRole="button" accessibilityState={{ selected: active }} onPress={() => { setPayMethod(value); setPayError(''); }} style={[styles.segment, active && { backgroundColor: colors.forest, borderColor: colors.forest }]}>
                  <Text style={[styles.segmentText, active && { color: readableOn(colors.forest), fontWeight: '800' }]}>{label}</Text>
                </Pressable>;
              })}
            </View>
            {payMethod === 'UPI' && <>
              <Text style={styles.label}>UPI ID</Text>
              <TextInput value={upiId} onChangeText={setUpiId} autoCapitalize="none" autoCorrect={false} placeholder="yourname@bank" placeholderTextColor="#89988e" style={styles.input} maxLength={100} />
              <Text style={styles.note}>Demo: try demo@campus — any valid UPI ID works.</Text>
            </>}
            {payMethod === 'Card' && <>
              <Text style={styles.label}>Card number</Text>
              <TextInput value={cardNumber} onChangeText={setCardNumber} keyboardType="number-pad" placeholder="1234 5678 9012 3456" placeholderTextColor="#89988e" style={styles.input} maxLength={19} />
              <Text style={styles.label}>Name on card</Text>
              <TextInput value={cardName} onChangeText={setCardName} autoCapitalize="words" placeholder="Student name" placeholderTextColor="#89988e" style={styles.input} maxLength={60} />
              <View style={styles.dateRow}>
                <View style={styles.flex}><Text style={styles.label}>Expiry</Text><TextInput value={cardExpiry} onChangeText={setCardExpiry} placeholder="MM/YY" placeholderTextColor="#89988e" keyboardType="numbers-and-punctuation" style={styles.input} maxLength={5} /></View>
                <View style={styles.flex}><Text style={styles.label}>CVV</Text><TextInput value={cardCvv} onChangeText={setCardCvv} placeholder="123" placeholderTextColor="#89988e" keyboardType="number-pad" secureTextEntry style={styles.input} maxLength={4} /></View>
              </View>
              <Text style={styles.note}>Demo card: 4111 1111 1111 1111 · any future MM/YY · any 3-digit CVV. Only the last 4 digits are saved.</Text>
            </>}
            {payMethod === 'NetBanking' && <>
              <Text style={styles.label}>Choose bank</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
                {onlineBanks.map(name => {
                  const active = bank === name;
                  return <Pressable key={name} accessibilityRole="button" accessibilityState={{ selected: active }} onPress={() => { setBank(name); setPayError(''); }} style={[styles.chip, active && styles.chipActive, active && { backgroundColor: colors.accent, borderColor: colors.accent }]}><Text style={[styles.chipText, active && styles.chipTextActive, active && { color: readableOn(colors.accent) }]}>{name}</Text></Pressable>;
                })}
              </ScrollView>
            </>}
            {!!payError && <Text style={styles.error}>{payError}</Text>}
            <Action title={payBusy ? 'Processing payment…' : 'Pay ' + rupees(o.total)} disabled={payBusy} onPress={() => payOnline(o)} />
            <Pressable accessibilityRole="button" disabled={payBusy} onPress={closeOnlinePay} style={[styles.outlineButton, { borderColor: mode === 'dark' ? '#4f5662' : '#cfd7cb' }]}><Text style={[styles.outlineButtonText, { color: mode === 'dark' ? '#f1f3f6' : colors.forest }]}>Cancel</Text></Pressable>
          </>}
        </View>}
        {qrOrderId === o.id && o.payment === 'Paid' && o.status !== 'Collected' && o.status !== 'Closed' && <View style={styles.qrCard}>
          <Text style={styles.qrOrderNumber}>Order #{o.number}</Text>
          <Text style={styles.note}>Student {o.studentId} · {rupees(o.total)} · Paid</Text>
          <PickupQr orderId={o.id} />
          <Text style={styles.note}>Show this QR to canteen staff. Staff scan it to hand over your order and mark it collected.</Text>
        </View>}
      </View>; })}
    </ScrollView>}
    {tab === 'settings' && <ScrollView contentContainerStyle={[styles.scroll, { paddingBottom: 20 + navHeight + 16 }]}>
      <View style={styles.orderCard}>
        <View style={styles.profileRow}>
          <View style={[styles.profileAvatar, { backgroundColor: colors.accent }]}><Text style={[styles.profileAvatarText, { color: readableOn(colors.accent) }]}>{student?.name.split(' ').map(n => n[0]).join('').slice(0, 2)}</Text></View>
          <View style={styles.flex}>
            <Text style={styles.itemName}>{student?.name || 'Student'}</Text>
            <Text style={styles.sub}>{student ? student.id + ' · ' + student.department + ' · Year ' + student.year : studentId}</Text>
          </View>
        </View>
        <Pressable accessibilityRole="button" onPress={switchStudent} style={[styles.outlineButton, { borderColor: mode === 'dark' ? '#4f5662' : '#cfd7cb' }]}>
          <Text style={[styles.outlineButtonText, { color: mode === 'dark' ? '#f1f3f6' : colors.forest }]}>Switch student ID</Text>
        </Pressable>
        <Text style={styles.note}>You stay signed in on this device until you switch student ID.</Text>
      </View>

      <View style={styles.orderCard}>
        <Text style={styles.sectionTitle}>Change password</Text>
        <Text style={styles.note}>Use at least 6 characters. Changing your password signs out other devices but keeps you signed in here.</Text>
        <Text style={styles.label}>Current password</Text>
        <TextInput value={currentPassword} onChangeText={setCurrentPassword} secureTextEntry autoCapitalize="none" autoCorrect={false} placeholder="Current password" placeholderTextColor="#89988e" style={styles.input} maxLength={100} />
        <Text style={styles.label}>New password</Text>
        <TextInput value={newPassword} onChangeText={setNewPassword} secureTextEntry autoCapitalize="none" autoCorrect={false} placeholder="At least 6 characters" placeholderTextColor="#89988e" style={styles.input} maxLength={100} />
        <Text style={styles.label}>Confirm new password</Text>
        <TextInput value={confirmPassword} onChangeText={setConfirmPassword} secureTextEntry autoCapitalize="none" autoCorrect={false} placeholder="Type the new password again" placeholderTextColor="#89988e" style={styles.input} maxLength={100} onSubmitEditing={changePassword} />
        {!!passwordError && <Text style={styles.error}>{passwordError}</Text>}
        {!!passwordStatus && <Text style={styles.note}>{passwordStatus}</Text>}
        <Action title={passwordBusy ? 'Updating…' : 'Update password'} disabled={!currentPassword || !newPassword || !confirmPassword || passwordBusy} onPress={changePassword} />
      </View>

      <View style={styles.orderCard}>
        <View style={styles.total}>
          <Text style={styles.sectionTitle}>Transaction history</Text>
          {spendingLoading && <ActivityIndicator size="small" color={mode === 'dark' ? colors.accent : colors.forest} />}
        </View>
        <Text style={styles.note}>Track how much you have spent in the canteen.</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
          {([['today', 'Today'], ['7d', '7 days'], ['30d', '30 days'], ['all', 'All time'], ['custom', 'Custom']] as const).map(([key, label]) => {
            const active = spendingRange === key;
            return <Pressable key={key} accessibilityRole="button" accessibilityState={{ selected: active }}
              onPress={() => { setSpendingRange(key); setShowAllSpending(false); setSpendingError(''); }}
              style={[styles.chip, active && styles.chipActive, active && { backgroundColor: colors.accent, borderColor: colors.accent }]}>
              <Text style={[styles.chipText, active && styles.chipTextActive, active && { color: readableOn(colors.accent) }]}>{label}</Text>
            </Pressable>;
          })}
        </ScrollView>
        {spendingRange === 'custom' && <View style={styles.customRangeBox}>
          <View style={styles.dateRow}>
            <View style={styles.flex}>
              <Text style={styles.note}>From (YYYY-MM-DD)</Text>
              <TextInput value={customFrom} onChangeText={setCustomFrom} placeholder="2026-12-01" placeholderTextColor="#89988e" keyboardType="numbers-and-punctuation" maxLength={10} style={styles.input} />
            </View>
            <View style={styles.flex}>
              <Text style={styles.note}>To (YYYY-MM-DD)</Text>
              <TextInput value={customTo} onChangeText={setCustomTo} placeholder={shiftDays(0)} placeholderTextColor="#89988e" keyboardType="numbers-and-punctuation" maxLength={10} style={styles.input} />
            </View>
          </View>
          <View style={styles.dateActions}>
            <Pressable accessibilityRole="button" onPress={() => setCustomTo(shiftDays(0))} style={[styles.outlineButton, styles.flex, { borderColor: mode === 'dark' ? '#4f5662' : '#cfd7cb' }]}>
              <Text style={[styles.outlineButtonText, { color: mode === 'dark' ? '#f1f3f6' : colors.forest }]}>Set To: Today</Text>
            </Pressable>
            <Pressable accessibilityRole="button" onPress={() => { setShowAllSpending(false); loadSpending('custom', customFrom, customTo); }} style={[styles.action, styles.applyRangeButton, { backgroundColor: colors.forest }]}>
              <Text style={[styles.actionText, { color: readableOn(colors.forest) }]}>Show total</Text>
            </Pressable>
          </View>
        </View>}
        {!!spendingError && <Text style={styles.error}>{spendingError}</Text>}
        {spending && <View style={[styles.spendingBox, { backgroundColor: colors.forest }]}>
          <Text style={[styles.heroKicker, { color: colors.accent }]}>
            {spending.from && spending.to ? (spending.from === spending.to ? shortDate(spending.from) : shortDate(spending.from) + ' – ' + shortDate(spending.to)) : spending.from ? 'From ' + shortDate(spending.from) : spending.to ? 'Up to ' + shortDate(spending.to) : 'All orders'}
          </Text>
          <Text style={[styles.spendingAmount, { color: readableOn(colors.forest) }]}>{rupees(spending.summary.totalSpent)}</Text>
          <Text style={[styles.spendingSub, { color: readableOn(colors.forest) }]}>
            {spending.summary.paidCount} {spending.summary.paidCount === 1 ? 'paid order' : 'paid orders'} · {spending.summary.itemCount} {spending.summary.itemCount === 1 ? 'item' : 'items'}
          </Text>
          {spending.summary.pendingCount > 0 && <Text style={[styles.spendingPending, { color: colors.accent }]}>
            Unpaid: {rupees(spending.summary.pendingTotal)} ({spending.summary.pendingCount})
          </Text>}
        </View>}
        {spending && spending.orders.length > 0 && <View style={styles.spendingList}>
          {(showAllSpending ? spending.orders : spending.orders.slice(0, 5)).map(o => <View key={o.id} style={[styles.spendingRow, { borderTopColor: mode === 'dark' ? '#3a3f48' : '#e5eae0' }]}>
            <View style={styles.flex}>
              <Text style={[styles.spendingRowTitle, { color: mode === 'dark' ? '#f1f3f6' : '#21332c' }]}>#{o.number} · {shortDate(o.paidAt || o.createdAt)}</Text>
              <Text style={styles.note}>{(o.status === 'Closed' ? 'Closed · ' : '') + o.payment + (o.payment === 'Paid' && o.paymentMethod ? ' · ' + o.paymentMethod : '') + ' · ' + o.items.reduce((n, i) => n + i.quantity, 0) + ' items'}</Text>
              <Pressable accessibilityRole="button" onPress={() => reorder(o)} hitSlop={6}><Text style={[styles.reorderLink, { color: mode === 'dark' ? colors.accent : colors.forest }]}>Reorder</Text></Pressable>
            </View>
            <Text style={[styles.price, o.payment !== 'Paid' && styles.spendingUnpaid]}>{rupees(o.total)}</Text>
          </View>)}
          {spending.orders.length > 5 && <Pressable accessibilityRole="button" onPress={() => setShowAllSpending(v => !v)} style={styles.showMoreButton}>
            <Text style={[styles.outlineButtonText, { color: mode === 'dark' ? colors.accent : colors.forest }]}>
              {showAllSpending ? 'Show fewer' : 'Show all ' + spending.orders.length + ' orders'}
            </Text>
          </Pressable>}
        </View>}
        {spending && spending.orders.length === 0 && !spendingLoading && <Text style={styles.note}>No orders found in this date range.</Text>}
      </View>

      <View style={styles.orderCard}>
        <Text style={styles.sectionTitle}>Appearance</Text>
        <Text style={styles.label}>Display mode</Text>
        <View style={styles.segmentRow}>
          {([['system', 'System'], ['light', 'Light'], ['dark', 'Dark']] as const).map(([value, label]) => {
            const active = prefs.mode === value;
            return <Pressable key={value} accessibilityRole="button" accessibilityState={{ selected: active }} onPress={() => updatePrefs({ mode: value })}
              style={[styles.segment, active && { backgroundColor: colors.forest, borderColor: colors.forest }]}>
              <Text style={[styles.segmentText, active && { color: readableOn(colors.forest), fontWeight: '800' }]}>{label}</Text>
            </Pressable>;
          })}
        </View>
        <Text style={styles.note}>
          {prefs.mode === 'system'
            ? 'Following your device appearance (' + (systemScheme === 'dark' ? 'Dark' : 'Light') + '). Remembered on this device.'
            : 'Personal override for ' + studentId + ', remembered on this device. Does not change the dashboard.'}
        </Text>

        <Text style={styles.note}>Color themes are managed by the canteen.</Text>
        {!!prefsStatus && <Text style={styles.note}>{prefsStatus}</Text>}
      </View>

      <View style={styles.orderCard}>
        <Text style={styles.sectionTitle}>Accessibility</Text>
        <View style={styles.settingRow}>
          <View style={styles.flex}>
            <Text style={styles.itemName}>Reduce animations</Text>
            <Text style={styles.note}>{deviceReducedMotion ? 'Enabled by your device settings.' : 'Use simpler transitions throughout the app.'}</Text>
          </View>
          <Switch
            value={prefs.reduceMotion || deviceReducedMotion}
            disabled={deviceReducedMotion}
            onValueChange={value => updatePrefs({ reduceMotion: value })}
            trackColor={{ false: '#c6cdc2', true: colors.forest }}
            thumbColor={mode === 'dark' ? '#f1f3f6' : '#ffffff'}
          />
        </View>
      </View>

      <View style={styles.orderCard}>
        <Text style={styles.sectionTitle}>Pickup & connection</Text>
        <Pressable accessibilityRole="button" onPress={async () => {
          const granted = await ensureNotificationPermission();
          setAlertStatus(granted ? 'Order-ready alerts are on.' : 'Notifications are blocked. Allow them in your phone settings.');
        }} style={[styles.outlineButton, { borderColor: mode === 'dark' ? '#4f5662' : '#cfd7cb' }]}>
          <Text style={[styles.outlineButtonText, { color: mode === 'dark' ? '#f1f3f6' : colors.forest }]}>Enable order-ready alerts</Text>
        </Pressable>
        {!!alertStatus && <Text style={styles.note}>{alertStatus}</Text>}
        <Text style={styles.note}>Orders start preparing right away. You get an alert as soon as any item becomes ready while the app is open — pay online in Your orders or at the billing counter, then show your pickup QR. Canteen staff scan it and confirm pickup to hand over your order.</Text>
        <View style={styles.settingMeta}>
          <Text style={styles.note}>Canteen: {name}</Text>
          <Text style={styles.note}>Server: {API}</Text>
          <Text style={styles.note}>Online payment: {paymentConfig.provider === 'stripe' ? 'Stripe Checkout' + (paymentConfig.testMode ? ' (test mode)' : '') : 'local demo'}</Text>
        </View>
        <Action title="Refresh menu & settings" onPress={async () => {
          setPrefsStatus('Refreshing…');
          try { await Promise.all([loadMenu(), refreshBrand(), loadSpending(), loadPaymentConfig()]); setPrefsStatus('Menu, settings and spending updated.'); }
          catch { setPrefsStatus('Could not reach the canteen server.'); }
        }} />
      </View>
    </ScrollView>}
    {tab === 'menu' && count > 0 && <View style={styles.floatingCart} onLayout={event => setCartBarHeight(event.nativeEvent.layout.height)}><CartMotionBar count={count} total={total} reduced={reducedMotion} glass={glassNavigation} onPress={() => setTab('cart')} /></View>}
    <View style={[styles.nav, styles.floatingNav, glassNavigation && styles.transparentNav]} onLayout={event => setNavHeight(event.nativeEvent.layout.height)}>
      {glassNavigation && <GlassView pointerEvents="none" glassEffectStyle="regular" colorScheme={mode} style={StyleSheet.absoluteFill} />}
    {(['menu','cart','orders','settings'] as Tab[]).map((t, i) => <Pressable key={t} onPress={() => selectTab(t)} style={styles.navItem}>
      {t === 'cart' ? <CartIcon active={tab === t} /> : t === 'settings' ? <SettingsIcon active={tab === t} /> : <Text style={[styles.navGlyph, tab === t && styles.navActive]}>{['▦','','◷',''][i]}</Text>}
      <Text style={[styles.navLabel, tab === t && styles.navActive]}>{t === 'menu' ? 'Home' : t === 'cart' && count ? 'Cart (' + count + ')' : t[0].toUpperCase() + t.slice(1)}</Text>
    </Pressable>)}</View>
    <Modal visible={!!stripeCheckout} animationType="slide" presentationStyle="pageSheet" onRequestClose={closeStripeCheckout}>
      {stripeCheckout && <SafeAreaView style={[styles.webviewSafe, { backgroundColor: colors.bg }]}>
        <View style={[styles.webviewHeader, { backgroundColor: colors.forest }]}>
          <View style={styles.flex}>
            <Text style={[styles.webviewTitle, { color: readableOn(colors.forest) }]}>Stripe Checkout</Text>
            <Text style={[styles.webviewSub, { color: readableOn(colors.forest) }]}>Order #{stripeCheckout.order.number} · {rupees(stripeCheckout.order.total)}</Text>
          </View>
          <Pressable accessibilityRole="button" onPress={closeStripeCheckout} style={styles.webviewClose}><Text style={[styles.webviewCloseText, { color: readableOn(colors.forest) }]}>Close</Text></Pressable>
        </View>
        <WebView
          source={{ uri: stripeCheckout.url }}
          startInLoadingState
          javaScriptEnabled
          domStorageEnabled
          onShouldStartLoadWithRequest={request => {
            if (request.url.includes('/api/payments/stripe/return')) {
              handleStripeReturn(request.url, stripeCheckout.order, stripeCheckout.sessionId);
              return false;
            }
            return true;
          }}
          onNavigationStateChange={navState => {
            if (navState.url && navState.url.includes('/api/payments/stripe/return')) handleStripeReturn(navState.url, stripeCheckout.order, stripeCheckout.sessionId);
          }}
          onError={() => {
            setStripeCheckout(null);
            setPayError('Could not load Stripe Checkout. Check the internet connection and try again.');
          }}
          renderLoading={() => <View style={[styles.webviewLoading, { backgroundColor: colors.bg }]}><ActivityIndicator color={mode === 'dark' ? colors.accent : colors.forest} /><Text style={styles.note}>Opening Stripe Checkout…</Text></View>}
          renderError={() => <View style={[styles.webviewLoading, { backgroundColor: colors.bg }]}><Text style={styles.error}>Could not load Stripe Checkout. Check the internet connection and try again.</Text></View>}
        />
      </SafeAreaView>}
    </Modal>
  </SafeAreaView>;
}
const baseStyles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#f5f6f1', paddingTop: Platform.OS === 'android' ? 24 : 0 },
  flex: { flex: 1 },
  login: { flex: 1, justifyContent: 'center', padding: 28, gap: 14 },
  brandMark: { width: 62, height: 62, borderRadius: 19, backgroundColor: '#d9f28a', alignItems: 'center', justifyContent: 'center', marginBottom: 12 },
  brandEmoji: { fontSize: 30 },
  brandLogo: { width: 54, height: 54, borderRadius: 14 },
  brandHeader: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 9 },
  headerLogo: { width: 34, height: 34, borderRadius: 8 },
  eyebrow: { color: '#56735e', fontSize: 10, fontWeight: '800', letterSpacing: 1.8 },
  loginTitle: { color: '#21332c', fontSize: 39, fontWeight: '800', letterSpacing: -1.8, lineHeight: 44 },
  sub: { color: '#65736b', fontSize: 15, lineHeight: 22 },
  label: { color: '#21332c', fontSize: 14, fontWeight: '700', marginTop: 10 },
  input: { backgroundColor: '#fff', borderWidth: 1, borderColor: '#dbe2d7', borderRadius: 12, paddingHorizontal: 15, paddingVertical: 12, fontSize: 15, color: '#21332c' },
  action: { backgroundColor: '#183c32', borderRadius: 12, padding: 15, alignItems: 'center', marginTop: 8 },
  actionText: { color: '#fff', fontSize: 15, fontWeight: '700' },
  disabled: { opacity: 0.5 },
  note: { color: '#65736b', fontSize: 12, lineHeight: 18 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 20, paddingVertical: 16, backgroundColor: '#fafbf7', borderBottomWidth: 1, borderBottomColor: '#dfe4db' },
  title: { color: '#21332c', fontSize: 29, fontWeight: '800', letterSpacing: -1, marginTop: 4 },
  avatar: { width: 40, height: 40, borderRadius: 20, backgroundColor: '#dce9cf', alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: '#274732', fontWeight: '800' },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  qrCard: { backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: '#dfe4db', padding: 14, gap: 8, alignItems: 'center' },
  qrOrderNumber: { color: '#21332c', fontSize: 21, fontWeight: '800', letterSpacing: -0.5 },
  qrCode: { backgroundColor: '#ffffff', borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  scroll: { padding: 16, gap: 14, paddingBottom: 28 },
  hero: { backgroundColor: '#183c32', borderRadius: 20, padding: 22, gap: 7, overflow: 'hidden' },
  heroKicker: { color: '#d9f28a', fontSize: 10, fontWeight: '800', letterSpacing: 1.8 },
  heroTitle: { color: '#fff', fontSize: 27, fontWeight: '800', letterSpacing: -1 },
  heroSub: { color: '#c4d5c9', fontSize: 14, lineHeight: 20 },
  heroBlob: { position: 'absolute', width: 150, height: 150, borderRadius: 75, right: -48, top: -58 },
  heroBlobSmall: { position: 'absolute', width: 72, height: 72, borderRadius: 36, right: 68, bottom: -38 },
  heroRing: { position: 'absolute', width: 120, height: 120, borderRadius: 60, borderWidth: 14, left: -44, bottom: -64 },
  heroFavPill: { alignSelf: 'flex-start', borderRadius: 16, paddingHorizontal: 11, paddingVertical: 6, marginTop: 4 },
  heroFavText: { fontSize: 11, fontWeight: '800' },
  homeWrap: { flex: 1 },
  homeDecor: { position: 'absolute', top: 0, left: 0, right: 0, height: 560, overflow: 'hidden' },
  decorBlob: { position: 'absolute', borderRadius: 999 },
  chips: { gap: 8, paddingVertical: 3 },
  chip: { borderWidth: 1, borderColor: '#dbe2d7', borderRadius: 24, paddingHorizontal: 15, paddingVertical: 9, backgroundColor: '#fff' },
  chipActive: { backgroundColor: '#d9f28a', borderColor: '#d9f28a' },
  chipText: { color: '#52635a', fontSize: 13, fontWeight: '600' },
  chipTextActive: { color: '#183c32', fontWeight: '800' },
  sectionTitle: { color: '#21332c', fontSize: 21, fontWeight: '800', letterSpacing: -0.6 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 12 },
  card: { width: '48%', backgroundColor: '#fff', borderRadius: 16, borderWidth: 1, borderColor: '#dfe4db', overflow: 'hidden' },
  photo: { width: '100%', height: 115 },
  photoFallback: { backgroundColor: '#e3eadc', alignItems: 'center', justifyContent: 'center' },
  foodEmoji: { fontSize: 42 },
  cardBody: { padding: 11, gap: 5 },
  cardTopRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  favIcon: { fontSize: 17, fontWeight: '800', paddingHorizontal: 2 },
  category: { color: '#65736b', fontSize: 11, fontWeight: '600' },
  itemName: { color: '#21332c', fontSize: 16, fontWeight: '700' },
  itemDescription: { color: '#65736b', fontSize: 12, lineHeight: 17 },
  price: { color: '#284b36', fontSize: 16, fontWeight: '800' },
  add: { borderWidth: 1, borderColor: '#96ad8c', borderRadius: 9, alignItems: 'center', padding: 8, marginTop: 3, backgroundColor: '#f3f7ed' },
  addText: { color: '#285343', fontWeight: '800', fontSize: 13 },
  stepper: { flexDirection: 'row', justifyContent: 'space-around', alignItems: 'center', borderRadius: 9, backgroundColor: '#183c32', padding: 7, marginTop: 3 },
  stepText: { color: '#fff', fontSize: 17, fontWeight: '800', paddingHorizontal: 4 },
  nav: { flexDirection: 'row', backgroundColor: '#fff', borderTopWidth: 1, borderColor: '#dfe4db', paddingVertical: 9 },
  floatingNav: { position: 'absolute', left: 16, right: 16, bottom: 20, backgroundColor: '#fff', borderTopWidth: 0, borderRadius: 28, overflow: 'hidden', paddingVertical: 10, zIndex: 3, elevation: 4 },
  transparentNav: { backgroundColor: 'transparent' },
  scrollFloating: { paddingBottom: 100 },
  floatingCart: { position: 'absolute', left: 16, right: 16, bottom: 92, borderRadius: 16, overflow: 'hidden' },
  cartBar: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: 'rgba(24,60,50,0.9)', paddingHorizontal: 18, paddingVertical: 12 },
  cartBarGlass: { backgroundColor: 'transparent', borderRadius: 16, overflow: 'hidden' },
  cartBarCount: { color: '#c4d5c9', fontSize: 12, fontWeight: '600' },
  cartBarTotal: { color: '#fff', fontSize: 20, fontWeight: '800' },
  cartBarButton: { backgroundColor: '#d9f28a', borderRadius: 11, paddingHorizontal: 15, paddingVertical: 13 },
  cartBarButtonText: { color: '#183c32', fontSize: 14, fontWeight: '800' },
  pressed: { opacity: 0.8, transform: [{ scale: 0.96 }] },
  navItem: { flex: 1, alignItems: 'center', gap: 2 },
  navGlyph: { color: '#89988e', fontSize: 22 },
  cartIcon: { width: 30, height: 26 },
  cartHandle: { position: 'absolute', left: 1, top: 4, width: 7, height: 2, borderRadius: 2, transform: [{ rotate: '15deg' }] },
  cartBasket: { position: 'absolute', left: 7, top: 6, width: 21, height: 12, borderWidth: 2, borderRadius: 2, transform: [{ skewX: '10deg' }] },
  cartRail: { position: 'absolute', left: 9, top: 19, width: 17, height: 2, borderRadius: 2 },
  cartWheel: { position: 'absolute', top: 22, width: 4, height: 4, borderRadius: 2 },
  navLabel: { color: '#65736b', fontSize: 11, fontWeight: '600' },
  navActive: { color: '#285b3a', fontWeight: '800' },
  cartRow: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: '#fff', padding: 14, borderRadius: 14 },
  clearCartButton: { paddingHorizontal: 8, paddingVertical: 6 },
  clearCartText: { fontSize: 13, fontWeight: '800' },
  pickupBox: { backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: '#dfe4db', padding: 14, gap: 8 },
  noteInput: { minHeight: 70, textAlignVertical: 'top' },
  addOnsBox: { backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: '#dfe4db', padding: 14, gap: 10, marginTop: 6 },
  addOnRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  addOnButton: { borderRadius: 9, paddingHorizontal: 12, paddingVertical: 8 },
  addOnButtonText: { fontSize: 12, fontWeight: '800' },
  orderActionsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 },
  smallButton: { paddingVertical: 8, paddingHorizontal: 12, marginTop: 0 },
  payOnlineButton: { backgroundColor: '#183c32', borderRadius: 11, paddingVertical: 9, paddingHorizontal: 12, alignItems: 'center', justifyContent: 'center' },
  payOnlineButtonText: { fontSize: 13, fontWeight: '800' },
  checkoutCard: { backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: '#dfe4db', padding: 14, gap: 8, marginTop: 4 },
  webviewSafe: { flex: 1 },
  webviewHeader: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 12 },
  webviewTitle: { fontSize: 16, fontWeight: '800' },
  webviewSub: { fontSize: 12, opacity: 0.85, marginTop: 2 },
  webviewClose: { paddingHorizontal: 12, paddingVertical: 8 },
  webviewCloseText: { fontSize: 14, fontWeight: '800' },
  webviewLoading: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10, padding: 24 },
  reorderLink: { fontSize: 12, fontWeight: '800', marginTop: 3 },
  total: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  orderCard: { backgroundColor: '#fff', borderRadius: 16, borderWidth: 1, borderColor: '#dfe4db', padding: 16, gap: 7 },
  ticketBox: { borderTopWidth: 1, borderTopColor: '#e5eae0', marginTop: 6, paddingTop: 10, gap: 6 },
  settingsIcon: { width: 26, height: 26 },
  sliderTrack: { position: 'absolute', left: 2, right: 2, height: 2, borderRadius: 2 },
  sliderKnob: { position: 'absolute', width: 8, height: 8, borderRadius: 4, borderWidth: 2 },
  profileRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  profileAvatar: { width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center' },
  profileAvatarText: { fontSize: 18, fontWeight: '800' },
  outlineButton: { borderWidth: 1, borderRadius: 11, paddingVertical: 11, paddingHorizontal: 14, alignItems: 'center', marginTop: 4 },
  outlineButtonText: { fontSize: 14, fontWeight: '700' },
  segmentRow: { flexDirection: 'row', gap: 8, marginTop: 4 },
  segment: { flex: 1, borderWidth: 1, borderColor: '#dbe2d7', borderRadius: 10, paddingVertical: 10, alignItems: 'center', backgroundColor: '#f5f6f1' },
  segmentText: { color: '#52635a', fontSize: 13, fontWeight: '600' },
  settingRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  customRangeBox: { gap: 8, marginTop: 2 },
  dateRow: { flexDirection: 'row', gap: 10 },
  dateActions: { flexDirection: 'row', gap: 10, alignItems: 'center' },
  applyRangeButton: { flex: 1, marginTop: 4, paddingVertical: 11, paddingHorizontal: 14 },
  spendingBox: { borderRadius: 14, padding: 16, gap: 4, marginTop: 4 },
  spendingAmount: { fontSize: 32, fontWeight: '800', letterSpacing: -1 },
  spendingSub: { fontSize: 13, fontWeight: '600', opacity: 0.85 },
  spendingPending: { fontSize: 12, fontWeight: '700', marginTop: 3 },
  spendingList: { marginTop: 4 },
  spendingRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 10, borderTopWidth: 1, gap: 10 },
  spendingRowTitle: { fontSize: 14, fontWeight: '700' },
  spendingUnpaid: { opacity: 0.65 },
  showMoreButton: { alignItems: 'center', paddingTop: 10 },
  settingMeta: { gap: 3, marginTop: 2 },
  status: { color: '#37643b', backgroundColor: '#e1f1df', paddingHorizontal: 9, paddingVertical: 5, borderRadius: 14, fontSize: 12, fontWeight: '700' },
  error: { color: '#a3332b', fontSize: 14 }
});

function readableOn(hex: string) {
  const rgb = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
  return rgb[0] * 0.299 + rgb[1] * 0.587 + rgb[2] * 0.114 > 145 ? '#171717' : '#ffffff';
}
function makeBrandStyles(colors: { forest: string; accent: string; bg: string }, dark: boolean): typeof baseStyles {
  const result = { ...baseStyles };
  const surfaces = new Set(['header', 'card', 'chip', 'nav', 'floatingNav', 'cartRow', 'orderCard', 'segment', 'pickupBox', 'addOnsBox', 'qrCard', 'checkoutCard']);
  const text = new Set(['title', 'qrOrderNumber', 'sectionTitle', 'itemName', 'itemDescription', 'loginTitle', 'sub', 'note', 'category', 'price', 'eyebrow', 'chipText', 'navLabel', 'navGlyph', 'label', 'segmentText']);
  const primary = new Set(['action', 'hero', 'stepper', 'cartBar', 'payOnlineButton']);
  const accent = new Set(['brandMark', 'chipActive', 'cartBarButton']);
  const primaryText = new Set(['actionText', 'heroTitle', 'stepText', 'cartBarTotal', 'payOnlineButtonText']);
  const accentText = new Set(['chipTextActive', 'cartBarButtonText']);
  for (const [key, original] of Object.entries(baseStyles)) {
    const style = { ...original } as Record<string, unknown>;
    if (dark && surfaces.has(key)) { style.backgroundColor = '#25282e'; if ('borderColor' in style) style.borderColor = '#41454d'; if ('borderBottomColor' in style) style.borderBottomColor = '#41454d'; }
    if (dark && text.has(key)) style.color = ['sub', 'note', 'category', 'eyebrow', 'navLabel', 'chipText', 'segmentText', 'itemDescription'].includes(key) ? '#b7bec9' : '#f1f3f6';
    if (dark && key === 'input') { style.backgroundColor = '#25282e'; style.color = '#f1f3f6'; style.borderColor = '#41454d'; }
    if (primary.has(key)) style.backgroundColor = colors.forest;
    if (accent.has(key)) { if ('borderColor' in style) style.borderColor = colors.accent; style.backgroundColor = colors.accent; }
    if (primaryText.has(key)) style.color = readableOn(colors.forest);
    if (accentText.has(key)) style.color = readableOn(colors.accent);
    if (key === 'safe') style.backgroundColor = colors.bg;
    if (key === 'navActive' || key === 'price' && !dark) style.color = dark ? colors.accent : colors.forest;
    (result as Record<string, unknown>)[key] = style;
  }
  return result;
}
