import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { OFFICIAL_TASKS, TaskId } from '../types/telemetry';

interface Props {
  selectedTask: TaskId;
  disabled: boolean;
  onSelect: (taskId: TaskId) => void;
}

export const TaskSelector: React.FC<Props> = ({ selectedTask, disabled, onSelect }) => {
  return (
    <View style={styles.grid}>
      {OFFICIAL_TASKS.map((task) => {
        const active = task.id === selectedTask;
        return (
          <TouchableOpacity
            key={task.id}
            disabled={disabled}
            onPress={() => onSelect(task.id)}
            style={[
              styles.card,
              active && styles.cardActive,
              disabled && styles.cardDisabled,
            ]}
          >
            <Text style={styles.moduleTag}>{task.moduleCode}</Text>
            <Text style={[styles.title, active && styles.titleActive]}>{task.title}</Text>
            <Text style={styles.metric} numberOfLines={2}>
              {task.metricSummary}
            </Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
};

const styles = StyleSheet.create({
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  card: {
    width: '48.5%',
    backgroundColor: '#1E293B',
    borderRadius: 10,
    padding: 10,
    borderWidth: 1.5,
    borderColor: '#334155',
  },
  cardActive: {
    borderColor: '#38BDF8',
    backgroundColor: '#0C4A6E',
  },
  cardDisabled: {
    opacity: 0.55,
  },
  moduleTag: {
    color: '#38BDF8',
    fontSize: 10,
    fontWeight: '700',
    marginBottom: 2,
  },
  title: {
    color: '#F1F5F9',
    fontSize: 13,
    fontWeight: '700',
    marginBottom: 2,
  },
  titleActive: {
    color: '#FFFFFF',
  },
  metric: {
    color: '#94A3B8',
    fontSize: 11,
  },
});
