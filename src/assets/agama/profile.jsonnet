// This is a Jsonnet file. Please, check https://jsonnet.org/ for more
// information about the language.
//
// The "hw.libsonnet" file contains hardware information from the "lshw" tool.
// Agama generates this file at runtime by running (with root privileges):
//
//   lshw -json
//
// There are included also helpers to search this hardware tree. To see helpers check
// "/usr/share/agama-cli/agama.libsonnet"
local agama = import 'hw.libsonnet';

// Find the biggest disk which is suitable for installing the system.
local findBiggestDisk(disks) =
  local sizedDisks = std.filter(function(d) std.objectHas(d, 'size'), disks);
  local sorted = std.sort(sizedDisks, function(x) -x.size);
  sorted[0];

// The disk to install the system on.
local disk = findBiggestDisk(agama.selectByClass(agama.lshw, 'disk'));

// Find how much physical memory system has.
local memory = agama.findByID(agama.lshw, 'memory').size;

{
  product: {
    // MicroOS only where the memory is too small for Tumbleweed (below 1 GB)
    id: if memory < 1000000000 then 'MicroOS' else 'Tumbleweed',
  },
  software: {
    // A desktop does not fit on a small disk (below 5 GB): only the base system there.
    patterns: [
      if disk.size < 5000000000 then 'base' else 'gnome',
    ],
  },
  user: {
    fullName: 'Jane Doe',
    userName: 'jane.doe',
    password: '123456',
  },
  root: {
    password: 'nots3cr3t',
  },
  storage: {
    boot: {
      configure: true,
      device: 'boot',
    },
    drives: [
      {
        search: disk.logicalname,
        alias: 'boot',
        partitions: [
          // Allow deleting existing partitions if needed to make space
          { search: '*', deleteIfNeeded: true },
          // The default file systems of the product: / and swap.
          { generate: 'default' },
        ],
      },
    ],
  },
}
