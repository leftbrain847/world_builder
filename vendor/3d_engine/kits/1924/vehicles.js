// 1924 vehicle kinds for vehicles.js: a car (a Model T-sized tourer), a delivery truck and a horse and cart.
// Speeds m/s, accel/brake m/s^2, lengths m, angles rad. turnRadius (m, at the rear axle) and maxSteer (front wheel
// angle) both limit steering; the tighter wins. latAcc: sideways grip, sets cornering speed.
// seatsAt: seat 0 is the driver (left-hand drive), then passengers; side = which door, fwd = m ahead of centre.
// The first kind is the one makeVehicle() makes when none is named.
export const vehicles = {
  car: {
    maxSpeed: 15, reverse: 3, accel: 2.4, brake: 6.5, coast: 0.5, wheelbase: 2.55, maxSteer: 0.6, turnRadius: 5, steerRate: 1.6,
    length: 3.9, width: 1.7, wheelRadius: 0.36, latAcc: 4,
    seatsAt: [{ side: 'left', fwd: -0.1 }, { side: 'right', fwd: -0.1 }, { side: 'left', fwd: -1 }, { side: 'right', fwd: -1 }],
  },
  truck: {
    maxSpeed: 11, reverse: 2.5, accel: 1.4, brake: 5, coast: 0.5, wheelbase: 3.4, maxSteer: 0.55, turnRadius: 7, steerRate: 1.3,
    length: 5.6, width: 2, wheelRadius: 0.45, latAcc: 3,
    seatsAt: [{ side: 'left', fwd: 1.2 }, { side: 'right', fwd: 1.2 }],
  },
  cart: { // horse and cart: the footprint includes the horse
    maxSpeed: 4, reverse: 1, accel: 1, brake: 3, coast: 0.8, wheelbase: 2.2, maxSteer: 0.7, turnRadius: 4, steerRate: 1.4,
    length: 5, width: 1.5, wheelRadius: 0.6, latAcc: 2,
    seatsAt: [{ side: 'left', fwd: -0.6 }, { side: 'right', fwd: -0.6 }],
  },
};
