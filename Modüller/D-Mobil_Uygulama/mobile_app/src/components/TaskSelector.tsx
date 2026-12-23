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
            <View style={[styles.modulePill, active && styles.modulePillActive]}>
              <Text style={[styles.moduleTag, active && styles.moduleTagActive]}>
                {task.moduleCode}
              </Text>
            </View>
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
    gap: 10,
  },
  card: {
    width: '48.2%',
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 12,
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    shadowColor: '#0F172A',
    shadowOpacity: 0.04,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 1,
  },
  cardActive: {
    borderColor: '#DC2626',
    backgroundColor: '#FEF2F2',
  },
  cardDisabled: {
    opacity: 0.55,
  },
  modulePill: {
    alignSelf: 'flex-start',
    backgroundColor: '#F0FDFA',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    marginBottom: 6,
  },
  modulePillActive: {
    backgroundColor: '#DC2626',
  },
  moduleTag: {
    color: '#0D9488',
    fontSize: 10,
    fontWeight: '800',
  },
  moduleTagActive: {
    color: '#FFFFFF',
  },
  title: {
    color: '#0F172A',
    fontSize: 14,
    fontWeight: '800',
    marginBottom: 3,
  },
  titleActive: {
    color: '#991B1B',
  },
  metric: {
    color: '#64748B',
    fontSize: 11,
    lineHeight: 15,
  },
});
