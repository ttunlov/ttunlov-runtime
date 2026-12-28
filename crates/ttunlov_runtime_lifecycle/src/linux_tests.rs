use super::parse_psi_some_avg10;

#[test]
fn parses_psi_memory_pressure_avg10() {
    let sample = "some avg10=12.34 avg60=1.20 avg300=0.05 total=999\n\
                  full avg10=0.00 avg60=0.00 avg300=0.00 total=0\n";
    assert!((parse_psi_some_avg10(sample) - 12.34).abs() < f64::EPSILON);
    assert!(parse_psi_some_avg10("full avg10=99.0\n").abs() < f64::EPSILON);
}
