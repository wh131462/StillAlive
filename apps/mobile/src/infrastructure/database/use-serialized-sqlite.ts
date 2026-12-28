import { useSQLiteContext } from 'expo-sqlite';
import { serializeSQLiteDatabase, type SerializedSQLiteDatabase } from './sqlite-database-queue';

export function useSerializedSQLiteDatabase(): SerializedSQLiteDatabase {
  return serializeSQLiteDatabase(useSQLiteContext());
}
