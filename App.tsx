import React from 'react';
import { StatusBar } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useHouseholdSession } from './src/session/useHouseholdSession';
import { HouseSignalView } from './src/ui/HouseSignalView';

export default function App() {
  const session = useHouseholdSession();
  return <SafeAreaProvider>
    <StatusBar barStyle="dark-content" />
    <HouseSignalView {...session} />
  </SafeAreaProvider>;
}
