import koffi from 'koffi';

const kernel = koffi.load('kernel32.dll');
const createJob = kernel.func('void * __stdcall CreateJobObjectW(void *, void *)');
const openProcess = kernel.func('void * __stdcall OpenProcess(uint32_t, int, uint32_t)');
const assign = kernel.func('int __stdcall AssignProcessToJobObject(void *, void *)');
const terminate = kernel.func('int __stdcall TerminateJobObject(void *, uint32_t)');
const close = kernel.func('int __stdcall CloseHandle(void *)');

// The shell is blocked on stdin until assigned. All of its descendants then
// inherit the job, including workers created just as the timeout fires.
export function attachJob(pid: number) {
  const job = createJob(null, null);
  if (!job) throw new Error('Cannot create Windows suite job');
  const processHandle = openProcess(0x0100 | 0x0001, 0, pid); // SET_QUOTA | TERMINATE
  try {
    if (!processHandle || !assign(job, processHandle)) {
      close(job);
      throw new Error('Cannot assign suite to Windows job');
    }
  } finally {
    if (processHandle) close(processHandle);
  }
  return {
    kill() {
      if (!terminate(job, 1)) throw new Error('Cannot terminate Windows suite job');
    },
    close() { close(job); },
  };
}
