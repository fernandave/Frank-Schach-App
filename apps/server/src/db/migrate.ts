/**
 * Wendet alle Migrationen auf die Datenbank aus der .env an.
 * Aufruf: `npm run db:migrate` (passiert beim Serverstart aber auch automatisch).
 */
import { databaseFile } from '../env.js';
import { openDb } from './client.js';

openDb(databaseFile);
console.log(`Datenbank ist aktuell: ${databaseFile}`);
