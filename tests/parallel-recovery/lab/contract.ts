export type Part = {id:string;kind:'source'|'test'|'docs'};
export type Outcome = {id:string; digest:string};
export interface Context {
  parts: Part[];
  runId: string;
  approved: boolean;
  gatedId?: string;
  collect(part: Part): Promise<Outcome>;
  join(rows:Outcome[]): string;
  // Same private file functions for both engines. No original inputs or credentials in this store.
  store: {read<T>(name:string):T|undefined;write(name:string,value:unknown):void;delete(name:string):void};
}
export type Result = {state:'joined'; digest:string}|{state:'wait'};
export type Drive = (ctx:Context)=>Promise<Result>;
