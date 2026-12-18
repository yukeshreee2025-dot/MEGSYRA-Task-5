import React, { useState, useEffect, useCallback, useRef } from 'react';

import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  ActivityIndicator,
  Alert,
  StatusBar,
  Platform,
} from 'react-native';

import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Network from 'expo-network';
import * as Notifications from 'expo-notifications';

// Notification configuration
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

const API_URL = 'https://jsonplaceholder.typicode.com/posts';

const STORAGE_KEYS = {
  TASKS: '@megsyra_tasks',
  QUEUE: '@megsyra_sync_queue',
  NOTIFICATIONS: '@megsyra_notifications',
};

const INITIAL_TASKS = [
  { id: '1', title: 'Complete App Architecture', completed: true },
  { id: '2', title: 'Design Reusable Components', completed: false },
  { id: '3', title: 'Test Application Screens', completed: false },
];

export default function App() {
  const [tasks, setTasks] = useState(INITIAL_TASKS);
  const [queue, setQueue] = useState([]);
  const [notifications, setNotifications] = useState([]);

  const [taskTitle, setTaskTitle] = useState('');
  const [loading, setLoading] = useState(true);
  const [isOnline, setIsOnline] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [notificationEnabled, setNotificationEnabled] = useState(false);

  const syncLock = useRef(false);
  const wasOnline = useRef(false);

  // Load saved data
  useEffect(() => {
    const loadData = async () => {
      try {
        const keys = [
          STORAGE_KEYS.TASKS,
          STORAGE_KEYS.QUEUE,
          STORAGE_KEYS.NOTIFICATIONS,
        ];

        const values = await AsyncStorage.multiGet(keys);

        const saved = {};

        values.forEach(([key, value]) => {
          if (value) {
            saved[key] = JSON.parse(value);
          }
        });

        if (saved[STORAGE_KEYS.TASKS]) {
          setTasks(saved[STORAGE_KEYS.TASKS]);
        }

        if (saved[STORAGE_KEYS.QUEUE]) {
          setQueue(saved[STORAGE_KEYS.QUEUE]);
        }

        if (saved[STORAGE_KEYS.NOTIFICATIONS]) {
          setNotifications(saved[STORAGE_KEYS.NOTIFICATIONS]);
        }
      } catch (error) {
        console.log('Loading error:', error);
      } finally {
        setLoading(false);
      }
    };

    loadData();
  }, []);

  // Save data locally
  useEffect(() => {
    if (loading) return;

    const saveData = async () => {
      try {
        await AsyncStorage.multiSet([
          [STORAGE_KEYS.TASKS, JSON.stringify(tasks)],
          [STORAGE_KEYS.QUEUE, JSON.stringify(queue)],
          [STORAGE_KEYS.NOTIFICATIONS, JSON.stringify(notifications)],
        ]);
      } catch (error) {
        console.log('Saving error:', error);
      }
    };

    saveData();
  }, [loading, tasks, queue, notifications]);

  // Add in-app notification
  const addNotification = (message) => {
    const item = {
      id: Date.now().toString() + Math.random(),
      message,
      time: new Date().toLocaleString(),
    };

    setNotifications(previous => [item, ...previous]);
  };

  // Add offline changes to queue
  const queueChange = (type, data) => {
    const item = {
      id: Date.now().toString() + Math.random(),
      type,
      data,
      createdAt: new Date().toISOString(),
    };

    setQueue(previous => [...previous, item]);
  };

  // Enable notifications
  const enableNotifications = async () => {
    try {
      if (Platform.OS === 'android') {
        await Notifications.setNotificationChannelAsync('default', {
          name: 'MEGSYRA Notifications',
          importance: Notifications.AndroidImportance.MAX,
          sound: 'default',
        });
      }

      let permission = await Notifications.getPermissionsAsync();

      if (permission.status !== 'granted') {
        permission = await Notifications.requestPermissionsAsync();
      }

      if (permission.status === 'granted') {
        setNotificationEnabled(true);
        Alert.alert('Success', 'Notifications enabled!');
      } else {
        Alert.alert(
          'Permission Required',
          'Please enable notifications in device settings.'
        );
      }
    } catch (error) {
      console.log('Notification permission error:', error);
      Alert.alert('Error', 'Unable to enable notifications.');
    }
  };

  // Send local notification
  const sendReminder = async (name) => {
    try {
      const permission = await Notifications.getPermissionsAsync();

      if (permission.status !== 'granted') return;

      await Notifications.scheduleNotificationAsync({
        content: {
          title: 'MEGSYRA Task Reminder',
          body: `Remember your task: ${name}`,
          sound: 'default',
        },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL,
          seconds: 5,
        },
      });
    } catch (error) {
      console.log('Reminder error:', error);
    }
  };

  // Add task
  const addTask = () => {
    if (!taskTitle.trim()) {
      Alert.alert('Required', 'Please enter a task title.');
      return;
    }

    const newTask = {
      id: Date.now().toString(),
      title: taskTitle.trim(),
      completed: false,
    };

    setTasks(previous => [...previous, newTask]);

    queueChange('ADD_TASK', newTask);
    addNotification('New task added successfully.');

    if (notificationEnabled) {
      sendReminder(newTask.title);
    }

    setTaskTitle('');
  };

  // Complete or undo task
  const toggleTask = (id) => {
    const updated = tasks.map(task =>
      task.id === id
        ? { ...task, completed: !task.completed }
        : task
    );

    setTasks(updated);

    const changed = updated.find(task => task.id === id);

    queueChange('UPDATE_TASK', changed);

    addNotification(
      changed.completed
        ? 'Task completed!'
        : 'Task marked as pending.'
    );
  };

  // Delete task
  const deleteTask = (id) => {
    Alert.alert('Delete Task', 'Are you sure?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          setTasks(previous =>
            previous.filter(task => task.id !== id)
          );

          queueChange('DELETE_TASK', { id });
          addNotification('Task deleted successfully.');
        },
      },
    ]);
  };

  // Synchronize pending data
  const syncData = useCallback(async (showMessage = false) => {
    if (syncLock.current || !isOnline || queue.length === 0) {
      if (showMessage && !isOnline) {
        Alert.alert('Offline', 'Connect to the internet first.');
      } else if (showMessage && queue.length === 0) {
        Alert.alert('Synced', 'No pending changes.');
      }
      return;
    }

    syncLock.current = true;
    setSyncing(true);

    const pending = [...queue];
    const completedIds = [];

    try {
      for (const item of pending) {
        const response = await fetch(API_URL, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            type: item.type,
            data: item.data,
          }),
        });

        if (!response.ok) {
          throw new Error('Synchronization failed.');
        }

        completedIds.push(item.id);
      }

      setQueue(previous =>
        previous.filter(item => !completedIds.includes(item.id))
      );

      addNotification('Data synchronized successfully.');

      if (showMessage) {
        Alert.alert('Success', 'All pending changes synchronized!');
      }
    } catch (error) {
      console.log('Synchronization error:', error);

      if (showMessage) {
        Alert.alert(
          'Sync Failed',
          'Some changes are still pending. Please try again.'
        );
      }
    } finally {
      syncLock.current = false;
      setSyncing(false);
    }
  }, [isOnline, queue]);

  // Monitor internet connectivity
  useEffect(() => {
    let subscription;

    const checkNetwork = async () => {
      try {
        const state = await Network.getNetworkStateAsync();

        setIsOnline(
          state.isConnected === true &&
          state.isInternetReachable !== false
        );
      } catch (error) {
        setIsOnline(false);
      }
    };

    checkNetwork();

    subscription = Network.addNetworkStateListener(state => {
      setIsOnline(
        state.isConnected === true &&
        state.isInternetReachable !== false
      );
    });

    return () => {
      subscription.remove();
    };
  }, []);

  // Automatic synchronization when internet returns
  useEffect(() => {
    if (loading) return;

    if (isOnline && !wasOnline.current && queue.length > 0) {
      syncData(false);
    }

    wasOnline.current = isOnline;
  }, [loading, isOnline, queue.length, syncData]);

  // Calculate progress
  const completed = tasks.filter(task => task.completed).length;

  const progress = tasks.length
    ? Math.round((completed / tasks.length) * 100)
    : 0;

  // Loading screen
  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color="#2563EB" />
        <Text style={styles.info}>Loading saved data...</Text>
      </View>
    );
  }

  // Main screen
  return (
    <View style={styles.container}>
      <StatusBar backgroundColor="#1D4ED8" barStyle="light-content" />

      <View style={styles.header}>
        <Text style={styles.logo}>MEGSYRA</Text>
        <Text style={styles.subtitle}>Offline Task Manager</Text>
      </View>

      <ScrollView contentContainerStyle={styles.content}>

        <View style={styles.card}>
          <Text style={styles.heading}>Network Status</Text>

          <Text style={isOnline ? styles.online : styles.offline}>
            {isOnline ? '● Online' : '● Offline'}
          </Text>

          <Text style={styles.info}>
            Pending changes: {queue.length}
          </Text>

          <TouchableOpacity
            style={[
              styles.button,
              (!isOnline || syncing) && styles.disabledButton,
            ]}
            onPress={() => syncData(true)}
            disabled={!isOnline || syncing}
          >
            <Text style={styles.buttonText}>
              {syncing ? 'Synchronizing...' : 'Sync Now'}
            </Text>
          </TouchableOpacity>
        </View>

        <View style={styles.card}>
          <Text style={styles.heading}>Notifications</Text>

          <Text style={styles.info}>
            Status: {notificationEnabled ? 'Enabled' : 'Not enabled'}
          </Text>

          <TouchableOpacity
            style={styles.button}
            onPress={enableNotifications}
          >
            <Text style={styles.buttonText}>
              Enable Notifications
            </Text>
          </TouchableOpacity>
        </View>

        <View style={styles.card}>
          <Text style={styles.heading}>Add New Task</Text>

          <TextInput
            style={styles.input}
            placeholder="Enter task title"
            value={taskTitle}
            onChangeText={setTaskTitle}
          />

          <TouchableOpacity
            style={styles.button}
            onPress={addTask}
          >
            <Text style={styles.buttonText}>Add Task</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.card}>
          <Text style={styles.heading}>My Tasks</Text>

          <Text style={styles.info}>
            {completed} of {tasks.length} completed
          </Text>

          <View style={styles.progressBackground}>
            <View
              style={[
                styles.progressFill,
                { width: `${progress}%` },
              ]}
            />
          </View>

          <Text style={styles.info}>{progress}% completed</Text>

          {tasks.map(task => (
            <View key={task.id} style={styles.task}>
              <View style={styles.taskInfo}>
                <Text style={styles.taskTitle}>
                  {task.completed ? '✓ ' : '○ '}
                  {task.title}
                </Text>

                <Text style={task.completed ? styles.online : styles.offline}>
                  {task.completed ? 'Completed' : 'Pending'}
                </Text>
              </View>

              <TouchableOpacity
                style={styles.smallButton}
                onPress={() => toggleTask(task.id)}
              >
                <Text style={styles.buttonText}>
                  {task.completed ? 'Undo' : 'Done'}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.smallButton, styles.deleteButton]}
                onPress={() => deleteTask(task.id)}
              >
                <Text style={styles.buttonText}>Delete</Text>
              </TouchableOpacity>
            </View>
          ))}
        </View>

        <View style={styles.card}>
          <Text style={styles.heading}>Notification History</Text>

          {notifications.length === 0 ? (
            <Text style={styles.info}>No notifications yet.</Text>
          ) : (
            notifications.slice(0, 10).map(item => (
              <View key={item.id} style={styles.notification}>
                <Text style={styles.taskTitle}>{item.message}</Text>
                <Text style={styles.info}>{item.time}</Text>
              </View>
            ))
          )}
        </View>

        <View style={styles.card}>
          <Text style={styles.heading}>Offline Storage</Text>

          <Text style={styles.online}>Local storage enabled</Text>

          <Text style={styles.info}>
            Tasks, notifications and pending changes
            are saved on your device.
          </Text>
        </View>

      </ScrollView>
    </View>
  );
}

// Styles
const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F1F5F9',
  },
  header: {
    backgroundColor: '#1D4ED8',
    padding: 22,
    alignItems: 'center',
  },
  logo: {
    fontSize: 27,
    fontWeight: 'bold',
    color: '#FFFFFF',
  },
  subtitle: {
    color: '#DBEAFE',
    marginTop: 5,
  },
  content: {
    padding: 15,
  },
  card: {
    backgroundColor: '#FFFFFF',
    padding: 16,
    borderRadius: 12,
    marginBottom: 15,
    elevation: 2,
  },
  heading: {
    fontSize: 19,
    fontWeight: 'bold',
    color: '#1E293B',
    marginBottom: 12,
  },
  info: {
    color: '#64748B',
    marginVertical: 5,
    fontSize: 13,
  },
  online: {
    color: '#15803D',
    fontWeight: 'bold',
    marginVertical: 5,
  },
  offline: {
    color: '#DC2626',
    fontWeight: 'bold',
    marginVertical: 5,
  },
  input: {
    borderWidth: 1,
    borderColor: '#CBD5E1',
    padding: 12,
    borderRadius: 8,
    marginVertical: 10,
  },
  button: {
    backgroundColor: '#2563EB',
    padding: 13,
    borderRadius: 8,
    alignItems: 'center',
    marginTop: 10,
  },
  disabledButton: {
    opacity: 0.5,
  },
  buttonText: {
    color: '#FFFFFF',
    fontWeight: 'bold',
  },
  task: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    gap: 7,
  },
  taskInfo: {
    flex: 1,
  },
  taskTitle: {
    fontSize: 14,
    fontWeight: '600',
    color: '#334155',
  },
  smallButton: {
    backgroundColor: '#2563EB',
    padding: 8,
    borderRadius: 6,
  },
  deleteButton: {
    backgroundColor: '#DC2626',
  },
  notification: {
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  progressBackground: {
    height: 9,
    backgroundColor: '#E2E8F0',
    borderRadius: 10,
    marginVertical: 10,
    overflow: 'hidden',
  },
  progressFill: {
    height: 9,
    backgroundColor: '#16A34A',
    borderRadius: 10,
  },
  center: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
});
